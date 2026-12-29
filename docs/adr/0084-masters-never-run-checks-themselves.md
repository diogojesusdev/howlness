# ADR-0084: Masters never run tests, E2E or checks themselves; the runtime enforces it

- **Status:** Accepted
- **Date:** 2026-12-29
- **Sources:** ADR-0080; the user's report about the Change Master session `26937d4c` (sprint-127452); `apps/engine/src/policy.ts` (`MASTER_EXCLUDED_TOOLS`, `masterShellDenial`), `apps/engine/src/config.ts`, `apps/engine/src/next-steps.ts`

## Context

ADR-0080 tells Masters, in prompt text only, to delegate early. A Change Master on "Allow all" offered a `send_prompt`
button ("run the pending UI E2E checks"), and after the click it ran Playwright, node probes and curl itself for
over four minutes. It read that as allowed: running tests changes no file, and the guidance let it keep a "quick
lookup". The user had to ask it to delegate. Both Masters share the `workspace-master` preset, which had no tool
exclusions and no shell guard, so nothing but the prompt stood in the way.

## Decision

A Master (Workspace Master or Change Master) never runs tests, E2E or Playwright, linters, type checks, builds, dev
servers, verification or browser checks. Not when the run is read-only, and not when the user, a message or a clicked
button asks. Every such run, and every fix, goes to a stage or worker session (`openspec_run_stage`,
`message_session`, `start_session`). Three layers:

1. **Prompts.** `MASTERS_NEVER_RUN_CHECKS` states the ban beside the delegate rule; `LEAD_DELEGATION_GUIDANCE` no
   longer lets a test run count as a "quick lookup".
2. **Tools.** The `workspace-master` preset excludes the file-writing tools, `start_command`/`read_command`/`stop_command`
   and the `ui_*` tools. Its shell stays, for fast reads.
3. **Shell and buttons.** `masterShellDenial` refuses test, check, build and dev runners in a Master's shell in every
   approval mode, judging only the program a command starts with (`shellCode()`, so quoted text never matches). Master
   next-step buttons must be typed delegating actions: `run_check` and a `send_prompt` that has the Master run or
   verify work are dropped with a pointer to the delegating actions.

## Why / alternatives considered

A prompt rule alone failed under a permissive approval mode and a button that asked for the opposite. The runtime
checks come before `classify`, as `presetToolDenial` does, so approval mode cannot loosen them. Rejected: a full shell
ban (Masters need `git`, `gh`, `openspec`, `rg` and worktree commands); changing `NEXT_STEPS_PINNED` (stage sessions
share it and do run tests).

## Consequences

- The shell guard is a list of known runners, not a sandbox: a `node` probe script or `curl` is not refused. The
  button refusal is a regex heuristic. The prompts carry the rest.
- A new runner means an edit to `policy.ts`. Letting a Master run checks again needs a new ADR superseding this one.
- Masters can still use sub-agents and MCP browser tools; not covered here.
