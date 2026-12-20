// Recall against a real pgvector HNSW index. Skipped without TEST_DATABASE_URL.
import { sql } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";

import { resetQuirkSchema, testDatabaseUrl } from "@/lib/db/testing/database";

// enable_sort/enable_seqscan off force the plan a large table gets: the HNSW
// index is then the only way to produce distance order. On a few thousand
// rows the planner would otherwise sort exactly and hide the bug.
const url = testDatabaseUrl({ enable_sort: "off", enable_seqscan: "off" });

const MODEL = "test-model";
const FOREIGN = "foreign-model";
const ROWS = 2000;
const MATCHING = 50; // rows of MODEL whose text contains the needle
const FOREIGN_MATCHING = 30; // needle rows from another embedder

describe.skipIf(!url)("searchAssets on a real HNSW index", () => {
  let db: Awaited<ReturnType<typeof resetQuirkSchema>>;
  let searchAssets: typeof import("@/lib/db/search").searchAssets;
  let query: number[];

  beforeAll(async () => {
    process.env.DATABASE_URL = url!;
    db = await resetQuirkSchema();
    ({ searchAssets } = await import("@/lib/db/search"));

    await db.execute(sql`
      insert into quirk_assets (title, asset_type, raw_text, embedding, embedding_model)
      select 'asset ' || g, 'text',
        case when g % ${ROWS / MATCHING} = 0 then 'needle ' || g else 'hay ' || g end,
        (select array_agg(random())::vector(1536) from generate_series(1, 1536) where g > 0),
        ${MODEL}
      from generate_series(1, ${ROWS}) g`);
    await db.execute(sql`
      insert into quirk_assets (title, asset_type, raw_text, embedding, embedding_model)
      select 'foreign ' || g, 'text', 'needle foreign ' || g,
        (select array_agg(random())::vector(1536) from generate_series(1, 1536) where g > 0),
        ${FOREIGN}
      from generate_series(1, ${FOREIGN_MATCHING}) g`);
    await db.execute(sql`analyze quirk_assets`);

    query = Array.from({ length: 1536 }, () => Math.random());
  });

  it("is really exercising the truncating HNSW path (control, no fix)", async () => {
    // The same filtered query without iterative scan. If this ever returns
    // most matches, the forced plan stopped applying and the recall test
    // below would pass for the wrong reason.
    const vector = `[${query.join(",")}]`;
    const rows = await db.execute(sql`
      select id from quirk_assets
      where embedding_model = ${MODEL} and raw_text ilike '%needle%'
        and embedding is not null
      order by embedding <=> ${vector}::vector
      limit 100`);
    expect(rows.length).toBeLessThan(MATCHING * 0.5);
  });

  it("returns the filtered matches the index alone would drop", async () => {
    const result = await searchAssets({
      text: "needle",
      embedding: query,
      embeddingModel: MODEL,
      limit: 100,
    });
    if (!result.ok) throw result.error;

    // HNSW is approximate even when iterative, so allow a small miss.
    expect(result.value.length).toBeGreaterThanOrEqual(MATCHING * 0.9);
    // Never a vector from another embedding space.
    expect(
      result.value.every((hit) => hit.asset.embeddingModel === MODEL),
    ).toBe(true);
    // strict_order: similarities never increase down the page.
    const scores = result.value.map((hit) => hit.similarity ?? 0);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
  });
});
