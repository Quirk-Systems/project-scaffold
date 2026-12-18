<!-- Generated: 2026-12-18 by AgentFile Forge. Revalidate against the repo when this date is more than 30 days old. -->

# CLAUDE.md

@AGENTS.md

## Claude Code specifics

Everything in `AGENTS.md` applies. This section covers only what Claude Code adds on top.

- **Path-scoped rules load on their own** when you touch matching files, so you don't need to open them first: `quirk-invariants` (registry, schema, offers and runs routes), `integrations` (library, email, API and pricing code) and `design-system` (app, components, emails, styles).
- **Commands**: `/quirk-ship` prepares a branch for review, `/quirk-fix-ci` diagnoses a failing check against the merged tree, and `/deps-audit` wraps `bun run deps:audit` with advisory research and reachability analysis.
- **Design Tribunal**: the `design-tribunal` skill runs the four read-only critic subagents in `.claude/agents` (design systems, experience, distinctiveness, then the referee) for UI review.
- **Session start**: `.claude/hooks/session-start.sh` installs dependencies with Bun and syncs the git hooks, so a fresh session can run `bun run validate` straight away.
- **Before calling work done**, run `bun run validate`. When a change needs an evidence receipt, generate it after that passes, against the commit that passed.
