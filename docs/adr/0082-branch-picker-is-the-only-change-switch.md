# ADR-0082: In an OpenSpec workspace the branch picker is the only way to switch the active change

- **Status:** Accepted (superseded in part by ADR-0098)
- **Date:** 2026-12-29
- **Sources:** the user's request and choices in the session of 2026-12-29: the OpenSpec top bar "sharing all of
  those buttons is very confusing/cluttered"; "remove the openspec change selector in the UI. only show the branch
  selector. changing branch should detect the active change in it and authomatically use that. branches will only
  have 1 active change at a time"; "use only the branch picker and don't keep archived changes in all changes.
  copilto sessions can access them, don't forbid them, but in the UI we don't need that"; ADR-0021, ADR-0064,
  ADR-0074, ADR-0077; `docs/UX.md` (OpenSpec rules).

## Context

ADR-0021 put a change picker beside the branch picker in an OpenSpec workspace's top bar, listing active and
archived changes, next to `+ New change…`. With the workspace name, the `openspec` tag and the tabs, the header was
crowded, and two pickers (branch and change) could disagree: a pick whose change lived on another branch showed
"Waiting for <change>" (ADR-0064), and an archived change could stay in view after the last open one was archived.
Since ADR-0074 every change has a branch, and the user's rule is that a branch has at most one open change.

## Decision

- In a Git-backed OpenSpec workspace the **branch picker is the only control that switches the active change**.
  There is no change picker and no `New change…` button in the top bar. A non-interactive label beside the branch
  picker (`ActiveChange.svelte`) shows the active change's title and step; it is not a button and has no chevron.
- The active change is **derived from the branch**: after a successful selection, the one non-archived change whose
  branch is that branch (`ChangeSummary.branch`, from the change's own checkout or the folder's current branch;
  never a name prefix guess). A branch with no open change shows "No open change on <branch>" with `New change…`
  next to it; a branch with several shows "N open changes on <branch>" and none of them, never a silent choice.
- Picking a branch runs one flow (`openspec/branchSelect.ts`): a branch that is a change's own checkout (ADR-0074)
  **pivots** the views to that change and runs no checkout, so the branch is never switched into the folder while
  another checkout holds it and nobody's files are moved or stashed; any other branch is checked out like before,
  and a refusal or failure starts the same sort-it-out session as before and **leaves the previous branch, label and
  views untouched**. While a pick runs the views show "Updating…", not the old change.
- A branch row names the change it holds when that is already known (the folder branch's changes and the branches of
  changes with their own checkout). Other branches are not read to find out.
- **Archived changes are not offered in the UI**: not in All changes, not in any picker, and never as a fallback
  active change (supersedes the archived fallback in `docs/UX.md` "Archiving keeps the change in view"). The engine
  APIs, the CLI and sessions still read, list and archive them.
- All changes stays (ADR-0077, ADR-0034): active changes only, the workspace-wide needs-you / working overview, and
  its answer and start/stop actions. In a Git-backed workspace it is not a second picker of the active change.
- Following a session (opening it, or a rail change group) only **shows** the change that session works on; a change
  with its own checkout pivots the label with no checkout, any other change on another branch leaves the branch
  alone (ADR-0064: starting or opening a session never switches the branch). The pick is remembered across reloads.
- A workspace that is not a Git repository has no branch; the rail's change groups and All changes remain the ways
  to open active work, and no branch is shown.

## Why / alternatives considered

The user asked for the branch selector alone, with the change detected from the branch, and chose to drop archived
changes from the UI. Keeping both pickers was the old, cluttered state. Prefetching every branch to mark its change
was rejected as too costly; the picker marks only branches whose change is already known. Guessing a change from a
branch-name prefix was rejected in favour of the change's recorded branch.

## Consequences

- **Supersedes ADR-0021** in full. Supersedes the "Waiting for <change>" chip of ADR-0064 (a picked change on another
  branch now pivots the label, or is not shown) while keeping its rule that a session never switches the branch.
  Supersedes the archived fallback of ADR-0077's views. ADR-0074's isolation is unchanged and is what the pivot relies on.
- `ChangeSummary.branch` and `OpenSpecOverview.branch` are part of the wire contract the views depend on.
- A branch with two open changes is a state the UI names but cannot resolve; the user archives or moves one.
- A post-checkout refresh failure ends the "Updating…" state with a failure toast; the views retry on the next event.
- Showing archived changes in the UI again, or a second change control in the top bar, reverses this decision.
