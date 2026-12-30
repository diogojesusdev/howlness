# ADR-0102: Checks runs outlive the MCP request; `run_checks` returns a run id and `check_run_status` reads the report

- **Status:** Accepted
- **Date:** 2026-12-30
- **Sources:** The user's report that `run_checks` hit a ~180 s tool timeout in Copilot CLI and the abort cancelled the check sub-agents; ADR-0090

## Context

ADR-0090 gave agents `run_checks`, a tool that started the picked checks as read-only sub-agents and returned the
combined report as its tool result. The tool ran on the MCP server, where a tool call has a deadline (~180 s in
Copilot CLI) and aborting the call aborts the signal it was passed. Long check sets outlived that deadline: the
call timed out, the request signal aborted the CheckRun's controller, and the checks were cancelled with no report.

## Decision

`run_checks` only starts the run. It resolves the provider, persists the live run card, starts the checks and returns
the run id immediately; the checks are owned by the session's own controller (stopped by the run card's Stop button
or a session stop), never by the MCP request signal.

A second native tool, `check_run_status(runId)`, reads the run record: while running it returns the per-check state
and tallies, and once the run has settled it returns the complete combined report (from the saved artifact or review
file, or from the report text kept on the run record when saving failed). It sits beside `run_checks` in the preset
tool lists, the Copilot MCP list, and is excluded from side chats and Masters like `run_checks`.

The tool descriptions, the `code-checks` skill, the orchestration guidance and the OpenSpec Checks session prompt
all say to call `run_checks` once and then poll `check_run_status` until it reports a terminal state.

## Why / alternatives considered

Keeping `run_checks` synchronous and raising the MCP timeout was not an option: the deadline belongs to the client,
the abort signal comes from it, and a checks run can legitimately take minutes. Returning progress through the MCP
notification channel was rejected because agents read tool results, not notifications. A run id plus a status tool
keeps the contract simple and gives the agent the full report in a tool result it can act on.

## Consequences

- The report is no longer in the `run_checks` result; any prompt or test that expected it there reads
  `check_run_status` instead.
- A check run keeps going after the tool call returns and completes even if the client cancels or re-sends the call.
- `check_run_status` is available only in a session's own tool set, not to sub-agents or hook runs (same as
  `run_checks`).
