# Plan: SPIKE — Copilot backend on `@github/copilot-sdk` instead of ACP

## Goal

Find out whether the Copilot backend in `apps/engine/src/copilot/` can move from
spawning `copilot --acp --stdio` (hand-written ACP client) to `@github/copilot-sdk`,
**without losing features**, and record the answer with evidence.

No production code changes in this session. The output is a spike report.

## Why

The ACP adapter is ~45 KB of hand-written wire code (`acp.ts`, `host.ts`, `session.ts`,
`types.ts`) that must be kept in step with a public-preview protocol. The SDK is the
supported client: typed events, typed permission/question handlers, an in-process
transport option.

## Steps

1. Create this worktree with a real install (`--install`) so a dependency can be added.
2. Install `@github/copilot-sdk` (no commit) and inventory its published surface:
   client, session, config, event union, handlers.
3. Build a feature-by-feature mapping against the ACP implementation's documented
   capability list (`docs/COPILOT-BACKEND.md` §3) with the SDK equivalent for each.
4. Probe the live SDK against the installed `copilot` CLI (1.0.124): start, auth status,
   model list, streaming text, a gated tool call through the permission handler,
   an `ask_user` round-trip, usage/credits, abort, resume, and the in-process (FFI)
   transport. Small prompts only.
5. Test what the current implementation does that the SDK cannot do, and the reverse.
6. Write the report into `docs/` next to the existing `SPIKE.md`, with the raw probe
   output as evidence, and land it.

## What "done" means

- A written verdict: migrate / stay / hybrid, with the evidence table.
- Every ✅ in the mapping backed by a probe result or a published type, not by prose.
- Every ❌ named, so the feature loss is explicit and can be accepted or rejected.
- `npm run check` passes (docs-only change must not break anything else).
- The spike report is landed on `main`.

## Not in scope

- Implementing the migration.
- Removing the ACP adapter.
