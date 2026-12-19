// @vitest-environment node
import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it, vi } from "vitest";

const dbMock = vi.hoisted(() => {
  const mock = {
    select: vi.fn(),
    execute: vi.fn(),
    transaction: vi.fn(),
  };
  mock.execute.mockResolvedValue([{ extversion: "0.8.3" }]);
  // The transaction hands the callback the same recorder, so query-shape
  // assertions see the statements run inside it.
  mock.transaction.mockImplementation(
    async (fn: (tx: typeof mock) => unknown) => fn(mock),
  );
  return mock;
});
vi.mock("./index", () => ({ db: dbMock }));

import {
  EMBEDDING_DIMENSIONS,
  normalizeSearchParams,
  pgvectorHasIterativeScan,
  searchAssets,
} from "./search";

function embedding(): number[] {
  return new Array(EMBEDDING_DIMENSIONS).fill(0);
}

const MODEL = "text-embedding-3-small";

describe("normalizeSearchParams", () => {
  it("applies default limit and offset", () => {
    const p = normalizeSearchParams({});
    expect(p.limit).toBe(20);
    expect(p.offset).toBe(0);
  });

  it("clamps limit into the 1..100 range", () => {
    expect(normalizeSearchParams({ limit: 0 }).limit).toBe(1);
    expect(normalizeSearchParams({ limit: -10 }).limit).toBe(1);
    expect(normalizeSearchParams({ limit: 9999 }).limit).toBe(100);
  });

  it("never returns a negative offset", () => {
    expect(normalizeSearchParams({ offset: -5 }).offset).toBe(0);
  });

  it("trims text and drops blank strings", () => {
    expect(normalizeSearchParams({ text: "  hello  " }).text).toBe("hello");
    expect(normalizeSearchParams({ text: "   " }).text).toBeUndefined();
  });

  it("lower-cases, trims, and de-duplicates tags", () => {
    expect(
      normalizeSearchParams({ tags: ["Lo-Fi", " lo-fi ", "Dreamy"] }).tags,
    ).toEqual(["lo-fi", "dreamy"]);
  });

  it("drops the tags field when nothing survives normalization", () => {
    expect(normalizeSearchParams({ tags: ["  ", ""] }).tags).toBeUndefined();
  });

  it("de-duplicates asset types and statuses", () => {
    const p = normalizeSearchParams({
      assetTypes: ["song", "song", "image"],
      statuses: ["captured", "captured"],
    });
    expect(p.assetTypes).toEqual(["song", "image"]);
    expect(p.statuses).toEqual(["captured"]);
  });

  it("clamps minSimilarity into the 0..1 range", () => {
    expect(
      normalizeSearchParams({
        embedding: embedding(),
        embeddingModel: MODEL,
        minSimilarity: 2,
      }).minSimilarity,
    ).toBe(1);
    expect(
      normalizeSearchParams({
        embedding: embedding(),
        embeddingModel: MODEL,
        minSimilarity: -1,
      }).minSimilarity,
    ).toBe(0);
  });

  it("accepts an embedding of the expected dimensionality", () => {
    expect(() =>
      normalizeSearchParams({
        embedding: embedding(),
        embeddingModel: MODEL,
      }),
    ).not.toThrow();
  });

  it("rejects an embedding with the wrong dimensionality", () => {
    expect(() =>
      normalizeSearchParams({ embedding: [1, 2, 3], embeddingModel: MODEL }),
    ).toThrow(RangeError);
  });

  it("rejects an embedding supplied without a model", () => {
    // Ranking across embedding spaces is noise, so the pairing is mandatory.
    expect(() => normalizeSearchParams({ embedding: embedding() })).toThrow(
      TypeError,
    );
    expect(() =>
      normalizeSearchParams({ embedding: embedding(), embeddingModel: "  " }),
    ).toThrow(TypeError);
  });

  it("trims the embedding model", () => {
    expect(
      normalizeSearchParams({
        embedding: embedding(),
        embeddingModel: `  ${MODEL}  `,
      }).embeddingModel,
    ).toBe(MODEL);
  });

  it("allows a model-free search when no embedding is supplied", () => {
    const p = normalizeSearchParams({ text: "lo-fi" });
    expect(p.embedding).toBeUndefined();
    expect(p.embeddingModel).toBeUndefined();
  });
});

describe("searchAssets query shape", () => {
  // The ordering below is a performance contract, not a result-order one:
  // `1 - distance DESC` and `distance ASC` return the same rows in the same
  // order, but only the latter lets pgvector use the HNSW index. Nothing else
  // in the suite would notice a regression, so it is asserted on the SQL.
  function recordingDb() {
    const captured: { where?: unknown; orderBy?: unknown } = {};
    const chain: Record<string, unknown> = {};
    Object.assign(chain, {
      from: () => chain,
      where: (value: unknown) => {
        captured.where = value;
        return chain;
      },
      orderBy: (value: unknown) => {
        captured.orderBy = value;
        return chain;
      },
      limit: () => chain,
      offset: () => Promise.resolve([]),
    });
    return { captured, chain };
  }

  const compile = (fragment: unknown) =>
    new PgDialect().sqlToQuery(fragment as SQL).sql;

  it("orders by ascending cosine distance, the form pgvector can index", async () => {
    const { captured, chain } = recordingDb();
    vi.mocked(dbMock.select).mockReturnValue(chain);

    const result = await searchAssets({
      embedding: embedding(),
      embeddingModel: MODEL,
    });
    expect(result.ok).toBe(true);

    const order = compile(captured.orderBy);
    expect(order).toContain("<=>");
    expect(order).toMatch(/asc/i);
    // The arithmetic form would order identically and index never.
    expect(order).not.toContain("1 -");
    expect(order).not.toMatch(/desc/i);
  });

  it("expresses minSimilarity as a distance bound, matching the ordering", async () => {
    const { captured, chain } = recordingDb();
    vi.mocked(dbMock.select).mockReturnValue(chain);

    await searchAssets({
      embedding: embedding(),
      embeddingModel: MODEL,
      minSimilarity: 0.25,
    });

    const where = compile(captured.where);
    expect(where).toContain("<=>");
    expect(where).not.toContain("1 -");
  });

  it("falls back to newest-first when no embedding is supplied", async () => {
    const { captured, chain } = recordingDb();
    vi.mocked(dbMock.select).mockReturnValue(chain);

    await searchAssets({ text: "lo-fi" });

    const order = compile(captured.orderBy);
    expect(order).toContain("created_at");
    expect(order).toMatch(/desc/i);
    expect(order).not.toContain("<=>");
  });
});

describe("pgvectorHasIterativeScan", () => {
  it.each([
    ["0.8.0", true],
    ["0.8.3", true],
    ["0.10.1", true],
    ["1.0.0", true],
    ["0.7.4", false],
    ["0.5.1", false],
    [null, false],
    ["garbage", false],
  ])("%s -> %s", (version, expected) => {
    expect(pgvectorHasIterativeScan(version)).toBe(expected);
  });
});

describe("searchAssets iterative scan", () => {
  // Without it, a filtered HNSW scan returns only ef_search candidates and
  // drops non-matches afterwards: on real pgvector 0.8.3 a forced HNSW plan
  // returned 0 of 50 matching rows, and 49 with iterative scan on.
  const executed = () =>
    vi
      .mocked(dbMock.execute)
      .mock.calls.map(
        ([query]) => new PgDialect().sqlToQuery(query as SQL).sql,
      );

  function passthroughChain() {
    const chain: Record<string, unknown> = {};
    Object.assign(chain, {
      from: () => chain,
      where: () => chain,
      orderBy: () => chain,
      limit: () => chain,
      offset: () => Promise.resolve([]),
    });
    return chain;
  }

  it("turns on strict-order iterative scan for semantic queries", async () => {
    vi.mocked(dbMock.execute).mockReset();
    vi.mocked(dbMock.execute).mockResolvedValue([{ extversion: "0.8.3" }]);
    vi.mocked(dbMock.select).mockReturnValue(passthroughChain());

    await searchAssets({ embedding: embedding(), embeddingModel: MODEL });

    expect(executed().some((q) => q.includes("hnsw.iterative_scan"))).toBe(
      true,
    );
    expect(executed().some((q) => q.includes("strict_order"))).toBe(true);
  });

  it("sends nothing for text-only queries", async () => {
    vi.mocked(dbMock.execute).mockClear();
    vi.mocked(dbMock.select).mockReturnValue(passthroughChain());

    await searchAssets({ text: "lo-fi" });

    expect(executed().some((q) => q.includes("hnsw.iterative_scan"))).toBe(
      false,
    );
  });
});

describe("searchAssets connection use", () => {
  // The pgvector version lookup takes its own pooled connection. Run inside an
  // open transaction, concurrent first searches could hold every connection
  // while waiting for one more, and the pool would stall.
  it("resolves pgvector support before opening the transaction", async () => {
    vi.resetModules();
    const events: string[] = [];
    vi.mocked(dbMock.execute).mockImplementation(async () => {
      events.push("execute");
      return [{ extversion: "0.8.3" }];
    });
    vi.mocked(dbMock.transaction).mockImplementation(
      async (fn: (tx: typeof dbMock) => unknown) => {
        events.push("transaction");
        return fn(dbMock);
      },
    );
    const chain: Record<string, unknown> = {};
    Object.assign(chain, {
      from: () => chain,
      where: () => chain,
      orderBy: () => chain,
      limit: () => chain,
      offset: () => Promise.resolve([]),
    });
    vi.mocked(dbMock.select).mockReturnValue(chain);
    const fresh = await import("@/lib/db/search");

    await fresh.searchAssets({ embedding: embedding(), embeddingModel: MODEL });

    // version lookup, then the transaction, then SET LOCAL inside it
    expect(events).toEqual(["execute", "transaction", "execute"]);
  });
});
