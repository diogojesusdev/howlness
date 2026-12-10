# Collapse process steps

## Goal

Between prompts, let the reader collapse and expand the agent's intermediate work (thinking, tool calls and the
narration before the answer), leaving the final agent output visible.

## Behaviour

- A **turn** is everything between one user prompt and the next.
- The **final output** of a turn is its last assistant message. It is never collapsed.
- A **process group** is a run of consecutive `thinking`, `tool` and non-final `assistant` items inside a turn,
  before its final output. Questions, approvals, sub-agents, errors and next steps stay visible and split groups.
- A group shows as one row ("Worked · 3 tool calls · thinking") that toggles open and closed.
- **Default:** groups of older turns are collapsed; groups of the latest turn are expanded.
- A header button collapses or expands all groups at once; it overrides the defaults. Per-group toggles override both.
- State is per browser view and resets when the session changes.

## Steps

1. `apps/desktop/src/lib/processGroups.ts`: pure `groupTimeline(items)` that returns entries (`item` or `process`)
   plus a flag for the latest turn. Unit tests beside it.
2. `ChatView.svelte`: render entries, the group row, and the collapse-all / expand-all control.
3. Verify: `npm run verify`; look at it in the running app (mock model) and check the desktop window.

## Done

- Older turns show only prompt + final answer (+ any question/approval/error), with a toggle to open the steps.
- The latest turn is fully expanded, including while it streams.
- The collapse-all control works in both directions; unit tests pass; `npm run verify` is green.
