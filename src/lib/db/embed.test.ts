// @vitest-environment node
import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  select: vi.fn(),
  update: vi.fn(),
  embedTexts: vi.fn(),
}));

vi.mock("./index", () => ({ db: mocks }));
vi.mock("./search", () => ({ searchAssets: vi.fn() }));
vi.mock("@/lib/ai/embeddings", () => ({
  buildAssetEmbeddingInput: (row: {
    title: string | null;
    rawText: string | null;
  }) =>
    [row.title?.trim(), row.rawText?.trim()].filter(Boolean).join("\n\n") ||
    null,
  embedText: vi.fn(),
  embedTexts: mocks.embedTexts,
  getConfiguredEmbeddingModel: () => "text-embedding-3-small",
}));

import {
  backfillPendingAssets,
  embedPendingAssets,
  MAX_STALLED_BATCHES,
} from "./embed";

const MODEL = "text-embedding-3-small";
const HASH = "hash-fnv1a-v1";
const vector = (position: number) =>
  Array.from({ length: 1536 }, (_, index) => Number(index === position));
const oldVector = vector(0);
const newVector = vector(1);
const hashVector = vector(2);

type Asset = {
  id: string;
  title: string | null;
  rawText: string | null;
  embedding: number[] | null;
  embeddingModel: string | null;
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function pending(row: Asset | null) {
  return Boolean(
    row &&
    (row.title?.trim() || row.rawText?.trim()) &&
    (row.embedding === null || row.embeddingModel !== MODEL),
  );
}

type Scenario = {
  name: string;
  change: (row: Asset) => Asset | null;
  embedded: number;
  remaining: number;
  initial?: Partial<Asset>;
};

const scenarios: Scenario[] = [
  {
    name: "does not overwrite a successful concurrent mutation",
    change: (row) => ({
      ...row,
      rawText: "new",
      embedding: newVector,
      embeddingModel: MODEL,
    }),
    embedded: 0,
    remaining: 0,
  },
  {
    name: "does not overwrite a concurrent hash-fallback mutation",
    change: (row) => ({ ...row, rawText: "new" }),
    embedded: 0,
    remaining: 1,
  },
  {
    name: "rejects a title change to null",
    change: (row) => ({ ...row, title: null }),
    embedded: 0,
    remaining: 1,
  },
  {
    name: "rejects an intervening model-tag change",
    change: (row) => ({
      ...row,
      embedding: newVector,
      embeddingModel: "other-model",
    }),
    embedded: 0,
    remaining: 1,
  },
  {
    name: "does not count a concurrently repaired asset",
    change: (row) => ({ ...row, embedding: newVector, embeddingModel: MODEL }),
    embedded: 0,
    remaining: 0,
  },
  {
    name: "does not count a concurrently deleted asset",
    change: () => null,
    embedded: 0,
    remaining: 0,
  },
  {
    name: "embeds unchanged pending content",
    change: (row) => row,
    embedded: 1,
    remaining: 0,
  },
  {
    name: "permits unchanged nullable input and model fields",
    initial: { title: null, embedding: null, embeddingModel: null },
    change: (row) => row,
    embedded: 1,
    remaining: 0,
  },
];

describe("embedPendingAssets conditional write", () => {
  it.each(scenarios)("$name", async (scenario) => {
    const before: Asset = {
      id: "00000000-0000-4000-8000-000000000001",
      title: "Title",
      rawText: "old",
      embedding: hashVector,
      embeddingModel: HASH,
      ...scenario.initial,
    };
    let current: Asset | null = { ...before };
    const entered = deferred<string[]>();
    const release = deferred<number[][]>();
    mocks.embedTexts.mockImplementationOnce(async (inputs: string[]) => {
      entered.resolve(inputs);
      return { ok: true, value: await release.promise };
    });
    mocks.select
      .mockReturnValueOnce({
        from: () => ({
          where: () => ({
            orderBy: () => ({ limit: async () => [{ ...before }] }),
          }),
        }),
      })
      .mockReturnValueOnce({
        from: () => ({
          where: async () => [{ value: Number(pending(current)) }],
        }),
      });

    // Compile the real Drizzle predicate, then model its affected-row result.
    // This is a query-contract unit test, not PostgreSQL integration.
    const returning = vi.fn(async () => {
      if (
        current &&
        pending(current) &&
        current.id === before.id &&
        current.title === before.title &&
        current.rawText === before.rawText &&
        current.embeddingModel === before.embeddingModel
      ) {
        current = { ...current, embedding: oldVector, embeddingModel: MODEL };
        return [{ id: current.id }];
      }
      return [];
    });
    const where = vi.fn((condition: SQL) => {
      const query = new PgDialect().sqlToQuery(condition);
      expect(query.sql).toContain('"quirk_assets"."id" = $1');
      expect(query.sql).toMatch(/"quirk_assets"\."embedding" is null/i);
      expect(query.sql).toContain(
        '"quirk_assets"."embedding_model" is distinct from $2',
      );
      expect(query.sql).toContain(
        '"quirk_assets"."title" is not distinct from $3',
      );
      expect(query.sql).toContain(
        '"quirk_assets"."raw_text" is not distinct from $4',
      );
      expect(query.sql).toContain(
        '"quirk_assets"."embedding_model" is not distinct from $5',
      );
      expect(query.params).toEqual([
        before.id,
        MODEL,
        before.title,
        before.rawText,
        before.embeddingModel,
      ]);
      return { returning };
    });
    const set = vi.fn(() => ({ where }));
    mocks.update.mockReturnValueOnce({ set });

    const running = embedPendingAssets();
    const inputs = await Promise.race([
      entered.promise,
      running.then(() => {
        throw new Error("Backfill exited before embedding");
      }),
    ]);
    expect(inputs).toEqual([
      [before.title, before.rawText].filter(Boolean).join("\n\n"),
    ]);
    const changed = scenario.change({ ...before });
    current = changed;
    release.resolve([oldVector]);

    expect(await running).toEqual({
      ok: true,
      value: { embedded: scenario.embedded, remaining: scenario.remaining },
    });
    expect(mocks.select.mock.calls[0]?.[0]).toHaveProperty("embeddingModel");
    expect(set).toHaveBeenCalledWith(
      expect.objectContaining({ embedding: oldVector, embeddingModel: MODEL }),
    );
    expect(returning).toHaveBeenCalledTimes(1);
    expect(current).toEqual(
      scenario.embedded
        ? { ...changed, embedding: oldVector, embeddingModel: MODEL }
        : changed,
    );
  });
});

describe("backfillPendingAssets retry on a stalled batch", () => {
  const batch = (embedded: number, remaining: number) => ({
    ok: true as const,
    value: { embedded, remaining },
  });

  // Injected so retries never wait on real timers.
  const fakeSleep = () => vi.fn().mockResolvedValue(undefined);

  it("retries a batch that wrote nothing instead of giving up", async () => {
    const runBatch = vi
      .fn()
      .mockResolvedValueOnce(batch(0, 3)) // every row changed mid-flight
      .mockResolvedValueOnce(batch(3, 0)); // retry settles them
    const sleep = fakeSleep();

    const result = await backfillPendingAssets({ runBatch, sleep });

    expect(result.ok).toBe(true);
    expect(result.ok && result.value).toEqual({
      embedded: 3,
      remaining: 0,
      stalled: false,
    });
    expect(runBatch).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledTimes(1);
  });

  it("backs off exponentially between retries", async () => {
    const runBatch = vi
      .fn()
      .mockResolvedValueOnce(batch(0, 2))
      .mockResolvedValueOnce(batch(0, 2))
      .mockResolvedValueOnce(batch(0, 2))
      .mockResolvedValueOnce(batch(2, 0));
    const sleep = fakeSleep();

    await backfillPendingAssets({ runBatch, sleep });

    expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([250, 500, 1000]);
  });

  it("resets the stall counter when a batch makes progress", async () => {
    // Two stalls, progress, then two more stalls: fewer than the limit in a
    // row, so the run must not give up.
    const runBatch = vi
      .fn()
      .mockResolvedValueOnce(batch(0, 5))
      .mockResolvedValueOnce(batch(0, 5))
      .mockResolvedValueOnce(batch(2, 3))
      .mockResolvedValueOnce(batch(0, 3))
      .mockResolvedValueOnce(batch(0, 3))
      .mockResolvedValueOnce(batch(3, 0));
    const sleep = fakeSleep();

    const result = await backfillPendingAssets({ runBatch, sleep });

    expect(result.ok && result.value).toEqual({
      embedded: 5,
      remaining: 0,
      stalled: false,
    });
    expect(runBatch).toHaveBeenCalledTimes(6);
  });

  it("gives up after the configured run of stalled batches", async () => {
    const runBatch = vi.fn().mockResolvedValue(batch(0, 4));
    const sleep = fakeSleep();

    const result = await backfillPendingAssets({
      runBatch,
      sleep,
      maxStalledBatches: 3,
    });

    expect(result.ok && result.value).toEqual({
      embedded: 0,
      remaining: 4,
      stalled: true,
    });
    // Three attempts, and no sleep after the last one.
    expect(runBatch).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenCalledTimes(2);
  });

  it("defaults to MAX_STALLED_BATCHES attempts", async () => {
    const runBatch = vi.fn().mockResolvedValue(batch(0, 1));

    const result = await backfillPendingAssets({
      runBatch,
      sleep: fakeSleep(),
    });

    expect(runBatch).toHaveBeenCalledTimes(MAX_STALLED_BATCHES);
    expect(result.ok && result.value.stalled).toBe(true);
  });

  it("reports each batch, flagging which retry a stall is", async () => {
    const runBatch = vi
      .fn()
      .mockResolvedValueOnce(batch(0, 2))
      .mockResolvedValueOnce(batch(2, 0));
    const onProgress = vi.fn();

    await backfillPendingAssets({
      runBatch,
      sleep: fakeSleep(),
      onProgress,
    });

    expect(onProgress.mock.calls.map(([p]) => p)).toEqual([
      { embedded: 0, remaining: 2, stalledAttempt: 1 },
      { embedded: 2, remaining: 0, stalledAttempt: 0 },
    ]);
  });

  it("stops without stalling when nothing is pending at all", async () => {
    const runBatch = vi.fn().mockResolvedValue(batch(0, 0));
    const sleep = fakeSleep();

    const result = await backfillPendingAssets({ runBatch, sleep });

    expect(result.ok && result.value).toEqual({
      embedded: 0,
      remaining: 0,
      stalled: false,
    });
    expect(runBatch).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it("propagates a failed batch instead of retrying it", async () => {
    const error = new Error("provider exploded");
    const runBatch = vi.fn().mockResolvedValue({ ok: false, error });
    const sleep = fakeSleep();

    const result = await backfillPendingAssets({ runBatch, sleep });

    expect(result.ok).toBe(false);
    expect(!result.ok && result.error).toBe(error);
    expect(runBatch).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it("passes batchSize through to each batch", async () => {
    const runBatch = vi.fn().mockResolvedValue(batch(1, 0));

    await backfillPendingAssets({ runBatch, sleep: fakeSleep(), batchSize: 7 });

    expect(runBatch).toHaveBeenCalledWith({ batchSize: 7 });
  });
});
