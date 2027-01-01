<!-- Generated: 2026-12-18 by AgentFile Forge. Revalidate against the repo when this date is more than 30 days old. -->

# project-scaffold

## What This Is

The production-ready Next.js boilerplate Quirk Systems projects start from, plus the Quirk OS registry (assets, experiments, pipelines and one-of-one offers). Additions should be broadly useful scaffolding, not specific to one project.

This file is the shared instruction set for every coding agent working here (Claude Code, Copilot, Codex). Claude Code layers `CLAUDE.md` on top of it.

## Stack

Bun 1.4 runs installs and scripts; Node `^22.22.2 || ^24.15.0` runs the app and the Vitest workers. Next.js 16 App Router, React 19, TypeScript strict, Tailwind v4 (CSS-first), Drizzle ORM over postgres-js against Supabase Postgres with pgvector, Auth.js v5, Vitest with React Testing Library, Playwright, Stripe, Resend, the Anthropic SDK and PostHog.

## Commands

```bash
bun install --frozen-lockfile   # install; bun.lock is the only lockfile
bunx eslint <file>              # lint one file
bunx vitest run <file>          # unit-test one file
bun run type-check              # tsc --noEmit (whole project, no per-file mode)
bun run test:halo               # node --test suite, separate from Vitest
TEST_DATABASE_URL=… bun run test:db  # *.db.test.ts against real Postgres + pgvector; skipped when unset, runs in CI's e2e job
bun run validate                # run before calling work done: contracts, lint, types, unit, halo, build
bun run test:e2e                # Playwright across three browsers; builds first, slow
```

## Architecture

- **Routes** live in the App Router. Components are Server Components unless they need hooks, browser APIs or event handlers.
- **Domain modules** live under the library tree: billing (Stripe checkout, portal, webhooks), email, the AI persona and register layer, and the Quirk registry (capture, scoring, the Goldilocks gate, offers).
- **The Drizzle schema is the source of truth** for the database; migrations are generated from it.
- **Third-party clients are lazy**: they are built on first use, so the app builds and boots with no secrets set.
- **Environment variables** are validated at startup with t3-env and Zod. Copy `.env.example` to `.env`; server variables are optional in the scaffold, and production builds require `AUTH_SECRET` and `DATABASE_URL`.
- **Evidence receipts** under `.quirk/evidence` bind each claim about a change to an exact commit. The Evidence Binding check validates them on every pull request.

## Conventions

### Do

- Import from `src/` through the `@/` alias, e.g. `import { cn } from "@/lib/utils"`.
- Build conditional class names with `cn()`; shadcn/ui components live in the `ui` components folder.
- Name hooks `use-<name>.ts`, components in PascalCase (shadcn files stay kebab-case), route files in lowercase.
- Add a test with every new component or utility: unit tests sit next to the source as `*.test.ts(x)`, end-to-end tests go in `e2e/`.
- Write conventional commits; commitlint and the pre-commit hooks enforce them along with ESLint, Prettier and the type check.
- Name branches `feature/`, `fix/` or `chore/`.

### Don't → do instead

- Don't use npm, yarn or pnpm → use `bun`.
- Don't add `tailwind.config.ts` → theme in `src/app/globals.css` under `@theme inline`, with OKLCH colours and a `.dark` class variant.
- Don't edit `src/styles/quirk-tokens.css` by hand → regenerate it from the pinned `Quirk-Systems/.github` commit named in its header.
- Don't unit-test Server Components in Vitest → cover them with Playwright.
- Don't decide a one-of-one claim with a read followed by a write → use one conditional `UPDATE … WHERE status = 'open' … RETURNING`; the returned row proves the win.
- Don't change a scoring weight, rounding or threshold as a tweak → scores are persisted, so plan it as a data change.
- Don't gate a mutation on the session object existing → start every app mutation route with `requireUser()`, which checks `session?.user?.id` and answers 401 before the body is read. A test walks every route file and fails on an ungated mutation handler; see the invariants file for the two deliberate exemptions.
- Don't add a library when an existing one covers the need → follow the patterns already in the tree.
- Don't commit `.env` files or secrets → add the variable to `.env.example` and `src/lib/env.ts`.

## Evidence receipts and merging

Read this before opening, updating or merging a pull request.

- **Every substantive path a pull request changes needs a covering receipt**: code, tests, docs, config and the lockfile alike. Only receipt files themselves are exempt. Generate receipts with `scripts/create_evidence_receipt.py` from `Quirk-Systems/.github`, after the subject commit has passed its checks.
- **Merge a receipt-bearing pull request with "Create a merge commit" only.** Squash discards the commit a receipt binds and rebase rewrites its SHA; either one leaves an orphaned receipt that fails Evidence Binding on every later pull request (#177).
- **After merging `main` into a receipt-bearing branch, bind one fresh receipt to a commit made after the merge, covering the branch's whole diff against the new base.** Evidence Binding counts only receipts whose subject commit descends from the pull request's base, so receipts written before the merge stop covering anything once the base moves.
- **Don't re-bind an orphaned receipt to the squash commit** → retire the receipt file. Re-binding attaches a reviewed claim to bytes nobody reviewed under it, which the governance rules forbid.
- **Evidence Binding skips Dependabot's own runs**: Dependabot writes no receipts, so the check is skipped only when Dependabot both opened the pull request and triggered the run (#177, #179). A push to a Dependabot branch by anyone else runs the full gate and needs a receipt for `package.json` and `bun.lock` like any other path. CI and CodeQL still run on every dependency update.

## Permissions

- **Without asking**: read anything, run the commands above, edit files within the task's scope.
- **Ask first**: adding a dependency, a schema migration, changing a CI workflow, deleting or retiring receipts, changing scoring arithmetic.
- **Never**: push to `main`, force-push a shared branch, commit secrets, push a commit made with `--no-verify` (a throwaway local merge in a detached worktree, as `/quirk-fix-ci` does, is fine), squash- or rebase-merge a receipt-bearing pull request.

## Context Pointers

- Working on offers, scoring, Goldilocks, the registry schema or claim/retire routes: read `.claude/rules/quirk-invariants.md` first. Its rules are correctness properties, not style.
- Touching Stripe, Resend, media storage, the AI layer or PostHog: read `.claude/rules/integrations.md` for the lazy-client pattern and each integration's contract.
- Working on UI or the Design Tribunal: read `.claude/rules/design-system.md`.
- Building an agent or choosing a Claude model: read `docs/recommendations/ai/AGENT_PATTERNS.md` and `docs/recommendations/ai/MODEL_SELECTION.md`.
- Planning a feature or a release: read `PROJECT.md` for the PRD, ADR and release templates.
- Updating dependencies: majors on peer-coupled packages (zod, t3-env, `@hookform/resolvers`, next-auth) are pinned in `.github/dependabot.yml` and land only through coordinated migrations; `bun run deps:audit` produces the ranked report.
- Everything else: `docs/recommendations/INDEX.md` indexes the recommendation docs.
