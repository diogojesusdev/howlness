# agents-always-land

## Goal
Make AGENTS.md say plainly that an agent session is not finished until its work has landed on `main`.

## Steps
1. Add a short-version rule and a "Done means landed" paragraph in section 5 of AGENTS.md.
2. Land with `node scripts/worktree.mjs land agents-always-land --wait`.

## Done
AGENTS.md requires landing on `main` at the end of every session that changed files, and this change is on `main`.
