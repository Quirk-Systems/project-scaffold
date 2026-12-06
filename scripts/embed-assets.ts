/**
 * Populate quirk_assets.embedding for assets that don't have one yet.
 *
 * Usage:
 *   bun run db:embed
 *
 * Requires EMBEDDINGS_API_KEY (see .env.example). Processes assets in
 * batches until none remain; safe to re-run at any time — already-embedded
 * assets are never touched.
 *
 * A batch that writes nothing because its rows changed mid-flight is retried
 * rather than ending the run; see backfillPendingAssets().
 */

import { isEmbeddingsConfigured } from "../src/lib/ai/embeddings";
import {
  backfillPendingAssets,
  MAX_STALLED_BATCHES,
} from "../src/lib/db/embed";

async function main() {
  if (!isEmbeddingsConfigured()) {
    console.error(
      "Embeddings not configured: set EMBEDDINGS_API_KEY in .env " +
        "(see .env.example for EMBEDDINGS_BASE_URL / EMBEDDINGS_MODEL overrides).",
    );
    process.exit(1);
  }

  const result = await backfillPendingAssets({
    onProgress: ({ embedded, remaining, stalledAttempt }) => {
      console.log(`Embedded ${embedded} assets (${remaining} remaining).`);
      if (stalledAttempt > 0) {
        console.warn(
          `Wrote nothing — those assets changed while being embedded. ` +
            `Retrying (attempt ${stalledAttempt}/${MAX_STALLED_BATCHES}).`,
        );
      }
    },
  });
  if (!result.ok) throw result.error;

  const { embedded, remaining, stalled } = result.value;
  if (stalled) {
    console.warn(
      `Gave up with ${remaining} still pending: ${MAX_STALLED_BATCHES} ` +
        `consecutive batches wrote nothing. Re-run to continue.`,
    );
  }
  console.log(`Done. ${embedded} assets embedded.`);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("Embedding backfill failed:", err);
    process.exit(1);
  });
