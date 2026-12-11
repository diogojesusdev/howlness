# Agent messages folded, child sessions nested, chat no longer overlays Artifacts

## Goal
1. The chat column must never paint over the Artifacts panel (long unbreakable message text widened the column).
2. Messages sent between sessions/agents (from session, orchestrator, app report) show folded by default (sender + one-line preview, click to expand) on a softer, tinted background.
3. In the Workspaces rail, a session launched by any other session (not only an orchestrator) sits right under its launcher, indented.

## Steps
- ChatView/CSS: pin chat grid column to `minmax(0, 1fr)`, clip the chat pane horizontally.
- ChatView: folded state for messages with `from`; restyle bubbles in workspace.css.
- orchestration.ts `nestLaunched`: nest under any launcher in the list; update test.

## Done
Unit tests + svelte-check pass; chat checked in the browser dev server with a long message next to the Artifacts panel.
