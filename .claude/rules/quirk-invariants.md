---
paths:
  - "src/lib/quirk/**"
  - "src/lib/db/**"
  - "drizzle/**"
  - "src/app/api/offers/**"
  - "src/app/api/runs/**"
---

# Quirk OS invariants

These are correctness properties, not style preferences. Code that violates one
is wrong even when it type-checks and the tests pass.

## An embedding is only comparable to embeddings from the same model

Two embedders write `quirk_assets.embedding`: the offline hash fallback in
`src/lib/quirk/embeddings.ts` and whatever provider model `EMBEDDINGS_API_KEY`
configures. They agree on width (1536) and disagree on meaning, so cosine
distance between vectors from different embedders is noise that sorts
confidently and ranks randomly. Width validation cannot catch it — the
dimensions match.

`quirk_assets.embedding_model` is what makes the mismatch representable.
Two rules hold it up, and both are load-bearing:

- **Every writer records the model.** `embedAssetText()` returns the vector and
  its model together precisely so they cannot be separated; `captureAsset()`,
  `mutateAsset()`, and `embedPendingAssets()` persist both. A write that sets
  `embedding` without `embedding_model` reintroduces an untyped vector.
- **Every similarity query filters on the model.** `normalizeSearchParams()`
  throws when `embedding` arrives without `embeddingModel`, and `searchAssets()`
  restricts ranking to matching rows. Do not relax that error into a default:
  guessing the model is how a foreign vector gets ranked.

Rows whose model does not match the configured one are not an error state. They
are pending work: `embedPendingAssets()` selects on
`embedding_model IS DISTINCT FROM <model>`, not on `embedding IS NULL`, so it
re-embeds them in place. Narrowing that back to a NULL check strands every row
the fallback wrote, permanently and silently — there is no other repair path.

Changing the configured model is therefore a backfill, not a config edit: until
`bun run db:embed` finishes, previously embedded assets drop out of semantic
results rather than ranking wrongly. That is the intended failure direction.

## A one-of-one is decided by the database, never by the application

`claimOffer()` and `retireOffer()` are single conditional statements —
`UPDATE … WHERE status = 'open' … RETURNING` — and the row that comes back is
the proof the caller won. A `null` return means someone else won, which is a
409, not an error.

Do not replace this with read-then-write. A `getOffer()` check followed by an
update reintroduces the race the conditional update exists to close: two
claimants can both read `open` and both write. `getOffer()` may be used to
choose the error _message_, never to decide whether the mutation is allowed.

The claim route is idempotent for the winner. When `claimOffer()` returns
`null`, the route re-reads the offer, and if it is already claimed by the
caller it returns 200 with the offer: a retry after a lost response, or a second
tab, must not tell the owner they lost. Only a different claimant gets the 409.
Retiring is a curatorial pull-back for open offers only; a claimed one-of-one
already belongs to someone.

## An asset can be minted exactly once, ever

`quirk_offers.asset_id` carries a unique constraint. `mintOffer()` relies on it
via `onConflictDoNothing`, and surfaces a second attempt as
`OfferAlreadyMintedError` → 409. The constraint is the enforcement; the error
type is only the reporting. Do not drop it in a migration.

## Goldilocks gates automatic minting, not human minting

`readGoldilocks()` is pure and deterministic: the same score profile always
produces the same verdict — `too_cold` (nobody would claim it), `too_hot`
(hold for human curation) or `just_right`. Only `just_right` auto-mints. It
gates the auto-mint inside `promoteRun()`
(`src/lib/quirk/experiments.ts`) only. `POST /api/offers` deliberately bypasses
it — heuristics drive, humans overrule.

Promotion must not fail because minting failed. Minting is best-effort inside
promote, and the reading (verdict, heat, reasons) is returned in the response so
the decision is auditable rather than silent.

## Scores are persisted, so their arithmetic is a migration concern

Changing a weight, a rounding precision, or a threshold in `scoring.ts` changes
values already written to `quirk_annotations` and shifts which assets clear the
Goldilocks band. Treat it as a data change with a plan, not a tuning tweak.

## Authenticated mutations fail closed

Every app mutation route starts with `requireUser()` (`src/lib/quirk/require-user.ts`).
It checks `session?.user?.id`, not the truthiness of the session wrapper:
Auth.js has shipped an advisory in exactly that shape, where a configuration
error populated the session object and existence-based checks passed anyway.

Both failure directions are a 401 that never reaches the mutation: a missing
session, and a session lookup that throws (a provider or configuration
failure), which used to surface as a 500 from Next. The gate runs before body
parsing, so an anonymous caller cannot spend embedding, storage, or model
quota.

Two routes are exempt on purpose, each held by a stronger check: the Stripe
webhook (signature verification) and run promotion (an independently signed
authority grant, Never #0001). `src/app/api/mutation-auth.test.ts` walks every
route file and fails on any other mutation handler that answers an anonymous
request with anything but 401, so a new route cannot ship ungated by accident.
