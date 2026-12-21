---
name: howlness-verify
description: "Verify a change to howlness before claiming it works: run the checks, exercise anything that renders, and report what was not verified. Use when a task changes code in this repository."
---

# Verify a howlness change

Use this before you tell the user a change works. `AGENTS.md` is the source of truth; this is the short version.

1. Run `npm run check` (engine `tsc` + desktop `svelte-check`).
2. Run `npm run test:unit`.
3. Run `npm run test:integration` when the engine or a session flow changed (~90 s; it boots a real engine with the mock provider).
4. Anything that renders is **not verified** until you looked at it in the running app. Use `ui_open`, `ui_snapshot`, `ui_act` and `ui_assert`, then read `ui_logs` before claiming it works. A unit test says nothing about a button that does nothing.
5. Do not run `git push` to `main` and do not force-push. Landing goes through `node scripts/worktree.mjs land <slug>`.

Report in the shape of `AGENTS.md` rule 8: what you ran and minor unchecked items go in the technical details; an untested main result is said up front. A half-tested claim costs more than an honest gap.
