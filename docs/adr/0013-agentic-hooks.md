# ADR-0013: Hooks are user-owned files, fail-open, with the shipped experimental ones off by default

- **Status:** Accepted
- **Date:** 2026-12-14 (updated 2026-12-15)
- **Sources:** `docs/PLAN.md` §13 AH1–AH6 (decided with the user, 2026-12-14; AH5 2026-12-15); [`docs/AGENTIC-HOOKS.md`](../AGENTIC-HOOKS.md) H1–H13, §1.1, §9

## Context

Users wanted their own checks and follow-ups at moments of a session — a tool call, the agent's final answer, a
budget, a schedule — without howlness building each one. The feature was designed with the user on 2026-12-14; the
design started from "howlness ships no hooks" and later shipped ten **experimental** hooks, off by default (§9.9).

## Decision

- **What a hook is:** a user-defined prompt or command attached to a trigger (all triggers of §2: session, prompt,
  tools, output, work, limits, git), which may allow, deny, rewrite, redo or act. The chat shows one compact row per
  trigger that fired; a rewrite keeps the original on the message; a redo replaces the pending answer.
- **Where hooks live:** one Markdown file per hook, `~/.howlness/customize/agentic-hooks/<id>.hook.md` (YAML
  frontmatter + prompt body). `~/.howlness/customize` becomes the home of user agents, skills, MCP servers and hooks
  (copied once from the data folder, which stays a fallback).
- **Fail-open:** a hook that fails, times out or answers nonsense is skipped, the session carries on, and the hook row
  says why (`timed out`, `failed: …`). No hook can block a session by breaking.
- **How a model hook runs:** a hidden one-shot run or hidden child session; default model `auto` (the fastest good
  model the backend has, with its documented fallbacks), effort low, 64k context (the hook sees only what it is
  given), tools none, 60 s timeout — all editable per hook.
- **No privilege widening:** `tools: session` gives a hook run the session's folder and approval mode, never more; a
  hook run cannot answer an approval card, so a call that would ask is refused. Loops are capped (a hook's own runs
  never fire hooks; `redo` is capped per prompt; a message a hook sends cannot re-fire the same hook).
- **Light run modes** (AH5, 2026-12-15): `inline`, `self-check`, `self-check-wait`, `context-check`, `oneshot`,
  `session`; the session waits only for hooks that can block; a `frequency` throttle.
- **Shipped hooks are experimental and off by default**; a refusal links to where the hook is switched off.

## Why / alternatives considered

Files the user owns make hooks editable by agents with ordinary file tools and portable across machines; a hidden
run keeps a hook's own model call out of the chat while staying inspectable. Fail-open because a broken user hook
must never wedge a session; no privilege widening because a hook file must not become an escalation path. Rejected:
hooks built into the engine as code (not user-editable), blocking on a broken hook, and one fixed model (cost and
availability differ per backend).

## Consequences

- Hook work touches Configure → Agentic hooks, the trigger/action engine, and agent hooks' own tests; Copilot has
  documented differences (`modify-args` becomes a refusal carrying the corrected call; no parent-question support).
- The built-in `agentic-hooks` skill explains the format and the trigger/action matrix to agents; the read-only
  `agentic_hooks` tool and recipes are not built yet (AH6).
- `.howlness/customize` is the user's home directory, never written by a session unless the user asked for a hook to
  be created ([ADR-0002](0002-never-touch-the-running-app.md)).
