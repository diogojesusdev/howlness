# ADR-0088: Code checks run side by side in one Checks session, report only, and hand their combined report to a persona session

- **Status:** Accepted
- **Date:** 2026-12-29
- **Sources:** the user's request in the Workspace Master session (2026-12-29: "run all those checks in parallel in
  subagents … a combined report with all findings separated by category … hand over to a persona session to judge and
  apply the relevant fixes … available outside openspec workspaces as well … adding code security"); the user's answers
  in the same conversation (Code quality reports only; individually selectable checks replace the merged pair; all fixes
  go through the hand-off); ADR-0086 (the merged "Code Review" check); `apps/engine/src/checks/`,
  `packages/protocol/src/checks.ts`, `apps/engine/src/features/openspec/runner.ts` (`CHECKS_STAGE`)

## Context

An OpenSpec change's code checks each ran in their own session, one after another, in an order the user set per folder
(`checkOrder`), because Code quality fixed what it found and so changed the code the next check read. Code review and
Code quality were offered together as one merged check, **Code Review** (ADR-0086). Each check left its result in a
different place (a review file, a session answer). Outside OpenSpec, agents had no prepared way to run the same checks.

## Decision

1. **Every check reports only.** Code review, Code quality, Code security, E2E Validation and custom check stages change
   nothing. They run on the read-only `checker` persona, which may use the shell to run tests and linters.
2. **One Checks session runs the picked checks side by side.** The Checks strip (and `openspec_run_stage` with stage
   `Checks`, or `POST …/changes/:change/checks { names, notes }`) starts one session (stage `Checks`, tag
   `openspec.checks`). It calls `run_checks`, which starts each check as its own read-only sub-agent with a fresh context,
   at most three at a time, and writes one combined report with a section per check. Each section has a status (pass,
   findings, could not run), a summary, and findings by severity (high, medium, low) with `file:line` and a proposed fix.
3. **The merged pair and the run order are gone.** Each check is picked on its own. The strip has no up/down buttons and
   no queue, and `checkOrder` is no longer read. An older name ("Code Review", "Code review & quality") picks Code quality
   and Code review (`LEGACY_CHECK_NAMES`). This replaces ADR-0086 point 4 and its last consequence.
4. **Code security is a built-in check.** It covers OWASP-style risks: injection, broken authentication or
   authorization, secrets in code, SSRF, path traversal, unsafe deserialization, insecure configuration and vulnerable
   dependencies.
5. **One report, kept where the run happened.** In an OpenSpec change the report is `checks-YYYYMMDD-HHMM.md` in the
   change's review folder, and each check's run record keeps its status, counts and the report's name
   (`CheckState.result`). Anywhere else it is published as a Workspace artifact. The session shows a live check-run card
   (a row per check, Stop, read the report, hand off), and each check is listed in the Sub-agents tab.
6. **Fixes go through a hand-off.** "Hand off to fix" (on the card and in the check reader) opens a dialog to pick the
   categories (those with findings come ticked) and a persona (not `checker`). It starts a new session with the
   findings, told to verify each one against the code, skip false positives and out-of-scope nits, fix only the real
   ones, run the tests, and report per finding. "Copy the prompt" gives the same text for a session already running.
7. **Outside OpenSpec, agents use it on their own.** The native `run_checks` tool (checks, target, files, notes) and the
   bundled `code-checks` skill are available in every session. Agents run them before calling a non-trivial change done,
   or when asked to review, check, audit or harden code. A UI to pick checks outside OpenSpec is not part of this.

## Why / alternatives considered

The checks ran one at a time only because one of them changed code; once every check reports only, they cannot make
each other out of date, so they can run side by side and the order no longer matters. A single report split by category
is what the user asked to hand over, and judging findings before fixing them avoids blindly applying false positives.
Rejected: keeping Code quality as a fixer (it would force the sequential queue back); one session per check in parallel
(several sessions for one question, and no single report); letting the Checks session fix findings itself (the user
chose to send every fix through a persona session).

## Consequences

- A check that must change code to do its job does not fit this model; it would be a stage, not a check.
- A Checks session holds up to three sub-agents at once; more checks wait for a free slot.
- The report format (`formatCombinedReport` / `parseCombinedReport` in `packages/protocol`) is shared by the engine,
  the UI and the hand-off prompt; changing it touches all three.
- Reading only one check's part of an OpenSpec report goes through the combined file; per-check review files from older
  runs still show in the reader.
