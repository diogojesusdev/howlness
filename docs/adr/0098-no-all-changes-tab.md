# ADR-0098: The side panel has no All changes tab; an OpenSpec workspace opens on OpenSpec Overview

- **Status:** Accepted
- **Date:** 2026-12-29
- **Supersedes:** ADR-0034 in full; in part ADR-0077 (All changes as the first tab), ADR-0082 (All changes stays), ADR-0049
  (the panel stays for All changes) and ADR-0075 (All changes answers approvals)
- **Sources:** the user, 2026-12-29: "user will be working on 1 openspec change at a time. do we really need the all changes
  tab?", then, after the losses below were listed, "remove it please", confirmed in a second session the same day

## Context

All changes listed every open change of a workspace, grouped by what it waited for, and could start, stop, answer and
message several of them. It was also the tab a workspace opened on, so the one change being worked on was a click away.

## Decision

- The All changes tab and its actions are removed: answering a question from the list, starting or stopping several
  changes, ticking rows, and "Tell changes…".
- **OpenSpec Overview is the first tab and the default** in an OpenSpec workspace. A saved "All changes" pick falls back to it.
- A change that starts waiting for the user no longer opens the side panel or switches its tab, and the panel carries no
  count of waiting sessions. The rail marks the change, and the top bar's Needs you lists it for every workspace.
- A stage prompt always goes to the composer to be edited first. Code checks start directly (ADR-0090).

## Why / alternatives considered

People work on one change at a time, so a workspace-wide list was not worth the first tab. The user was told what would be
lost and accepted it.

## Consequences

- Several changes are started, stopped or answered one at a time, or by asking the Workspace Master.
- Bringing back a list of all changes, or a bulk action over changes, reverses this decision.
