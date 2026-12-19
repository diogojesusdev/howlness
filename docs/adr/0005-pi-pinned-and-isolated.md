# ADR-0005: PI runs in-process, pinned exactly and isolated in `apps/engine/src/pi` (with lazy imports)

- **Status:** Accepted
- **Date:** 2026-12-08 (updated 2026-12-12 for the Copilot-only edition)
- **Sources:** `docs/PLAN.md` §1 D2, D8; `docs/PLAN.md` §4.1–§4.3; [`docs/DISTRIBUTION.md`](../DISTRIBUTION.md) › Editions; [`AGENTS.md`](../../AGENTS.md) §4, §6

## Context

howlness is built on the PI coding agent (`@earendil-works/pi-coding-agent`), which streams events, gates tool calls,
answers questions and holds sessions in memory. PI ships breaking changes in minors, and howlness needs behaviour PI
does not offer (prompts, tools, providers, loop/compaction/retries, session storage; D8). Since 2026-12-12 a second
published edition, `howlness-app-copilot` (`--copilot-only`), leaves the PI packages out of its dependencies
altogether ([ADR-0012](0012-npm-launcher-and-editions.md)).

## Decision

- **PI SDK in-process**, behind a thin adapter: our behaviour lives in PI extensions and custom tools, not in a
  reimplementation of the agent loop over RPC (D2). The engine is a long-lived Node process with PI sessions as
  in-process objects, which is what makes steering, fork, approvals and blocking questions possible.
- **Pinned to an exact version** (`@earendil-works/pi-coding-agent@1.8.0`, no carets). Upgrade monthly or when a
  needed feature lands; a bump touches one directory plus the conformance test. If the loop itself must change, use
  PI's documented **local packages** flow (`scripts/use-local-packages.mjs`) rather than forking the app (D8).
- **All PI imports live in `apps/engine/src/pi/`** and nowhere else; `pi-conformance.test.ts` asserts every event
  shape consumed. Do not import PI outside that folder.
- **PI imports stay lazy**: `import('@earendil-works/…')` inside functions, never at the top of a module, or the
  Copilot-only edition will not boot (it has no PI packages installed; the engine forces the Copilot CLI backend and
  never starts the PI runtime).

## Why / alternatives considered

SDK over CLI/RPC: typed events, in-process tool gating, blocking questions and child sessions for sub-agents; an RPC
shape would force reimplementing dialogs over a JSON protocol for no benefit in a Node-only product (`PLAN.md` §3.2).
A wide importer surface would make every PI minor a product-wide change instead of a one-directory change. A patched
PI fork would cost maintenance; documented local packages are the escape hatch.

## Consequences

- Upgrading PI is a bounded task (conformance + fake-provider e2e suites), not a refactor.
- Two editions must both boot from the same engine bundle: any new PI use in a core file breaks the Copilot-only
  package, whose smoke test fails if anything of PI is installed.
- The trust model (`PLAN.md` §4.4) loads only bundled extensions and tools by default; project `.pi/extensions` and
  project MCP servers need an explicit per-scope opt-in; tool gating is best effort inside the process, not a sandbox.
