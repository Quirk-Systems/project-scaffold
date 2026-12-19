// The one-of-one under real concurrency. Skipped without TEST_DATABASE_URL.
import { sql } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { quirkAssets, quirkOffers, users } from "@/lib/db/schema";
import { resetQuirkSchema, testDatabaseUrl } from "@/lib/db/testing/database";

const url = testDatabaseUrl();
const CLAIMANTS = 50;

describe.skipIf(!url)("one-of-one against real Postgres", () => {
  let db: Awaited<ReturnType<typeof resetQuirkSchema>>;
  let offers: typeof import("@/lib/quirk/offers");
  let userIds: string[];

  beforeAll(async () => {
    process.env.DATABASE_URL = url!;
    process.env.SKIP_ENV_VALIDATION = "1";
    delete process.env.ANTHROPIC_API_KEY; // deterministic fallback pitch
    db = await resetQuirkSchema();
    offers = await import("@/lib/quirk/offers");
    const rows = await db
      .insert(users)
      .values(
        Array.from({ length: CLAIMANTS }, (_, i) => ({
          email: `claimant-${i}@example.test`,
        })),
      )
      .returning({ id: users.id });
    userIds = rows.map((row) => row.id);
  });

  beforeEach(async () => {
    await db.execute(sql`truncate quirk_offers, quirk_assets cascade`);
  });

  async function newAsset() {
    const [asset] = await db
      .insert(quirkAssets)
      .values({ title: "Race subject", assetType: "text", rawText: "one" })
      .returning({ id: quirkAssets.id });
    return asset!.id;
  }

  it(`lets exactly one of ${CLAIMANTS} simultaneous claims win`, async () => {
    const offer = await offers.mintOffer({ assetId: await newAsset() });

    const results = await Promise.all(
      userIds.map((userId) => offers.claimOffer({ offerId: offer.id, userId })),
    );

    const winners = results.filter((result) => result !== null);
    expect(winners).toHaveLength(1);
    const [stored] = await db
      .select()
      .from(quirkOffers)
      .where(sql`${quirkOffers.id} = ${offer.id}`);
    expect(stored!.status).toBe("claimed");
    expect(stored!.claimedBy).toBe(winners[0]!.claimedBy);
  });

  it("mints at most one offer per asset under concurrent mints", async () => {
    const assetId = await newAsset();

    const settled = await Promise.allSettled(
      Array.from({ length: 20 }, () => offers.mintOffer({ assetId })),
    );

    expect(settled.filter((s) => s.status === "fulfilled")).toHaveLength(1);
    const rejected = settled.filter(
      (s): s is PromiseRejectedResult => s.status === "rejected",
    );
    expect(rejected).toHaveLength(19);
    for (const failure of rejected) {
      expect(failure.reason).toBeInstanceOf(offers.OfferAlreadyMintedError);
    }
  });

  it("refuses to retire an offer that was claimed first", async () => {
    const offer = await offers.mintOffer({ assetId: await newAsset() });
    const [claim, retire] = await Promise.all([
      offers.claimOffer({ offerId: offer.id, userId: userIds[0]! }),
      offers.retireOffer(offer.id),
    ]);
    // Whichever statement lands first wins; never both.
    expect([claim, retire].filter((r) => r !== null)).toHaveLength(1);
  });
});
