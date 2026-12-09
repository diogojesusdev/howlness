# ui-batch — prompt marks, frozen OpenSpec ticks, Configure tab

Three requests, one branch (`howl/ui-batch`), landed together.

## 1. OpenSpec tasks are read-only

The task list in the right-side OpenSpec panel shows a tick-box per task, and clicking it calls
`POST /api/openspec/.../tasks/tick`, which writes the change's `tasks.md`. Ticking a box by hand is not
how the panel is meant to be used: the agent ticks its own tasks when it finishes a step, and a manual
tick makes the progress in the panel disagree with the work.

**Done means** the task list still renders, still shows `done` state from `tasks.md`, still collapses —
but nothing in the UI writes `tasks.md`. The tick endpoint stays (the agent-facing flow is unchanged),
only the clickable box goes.

## 2. Teleport marks on the prompt rail

Long sessions are hard to navigate: the only way back to an earlier prompt is to scroll. Each AI session
gets a small rail of marks down the right edge of the chat column — one mark per prompt the user typed,
in order, with the mark nearest the viewport looking active.

- Hovering a mark shows a tooltip with the first line of that prompt.
- Clicking a mark scrolls the chat so that prompt is at the top.
- The rail overlays the chat's own right edge (like the existing quote button overlay). It must not
  add a grid column or shrink the message column: the chat keeps every pixel it has today, and the
  marks sit in the scroller's own scrollbar gutter.

**Not a mark:** anything the user did not type. Orchestrator/app/review/resend items and tool results are
skipped; only `kind: 'user'` items without a `from` origin get a mark, so the rail reads as "the prompts
I wrote".

**Done means** every session with at least two prompts shows a rail; hovering shows the prompt's first
line, truncated with an ellipsis; clicking scrolls to the prompt; the active mark tracks scrolling; the
rail disappears when there is nothing to navigate (one or zero prompts) and is not shown while the
timeline is empty.

## 3. Configure tab

Implement `agents-todo/configure-tab/plan.md` (see that file for the full design): Copilot CLI gets the
same resource folders as a project (`~/.copilot/skills`, `~/.copilot/agents`, the MCP servers in
`~/.copilot/mcp-config.json`), a skill or agent can be switched off per resource without deleting it,
and a new **Configure** tab holds Skills / Agents / MCP servers subtabs.

## Steps

1. `agents-todo/ui-batch/plan.md` — this file, committed first.
2. Feature 1: drop the clickable tick in `openspec/TaskChecklist.svelte` and the `onToggle` wiring in
   `openspec/OpenSpecPanel.svelte`.
3. Feature 2: `PromptRail.svelte` + wiring in `components/ChatView.svelte`, styles in
   `theme/workspace.css`.
4. Feature 3: take the Configure-tab work (engine resources/state/routes plus the UI) and finish what
   the plan still lists as open.
5. `npm run verify`, then look at all three in the Electron window.
6. Land `ui-batch` through `node scripts/worktree.mjs land`.

## Decisions

- **The rail overlays, it does not take a column.** `ChatView`'s scroller is a single-column grid; adding
  a column would narrow every message. Marks are painted in the scroller's right gutter, invisible until
  hover, so the reading width does not change.
- **One mark per prompt, not per message.** A rail with forty marks is not navigation. Marks are spaced
  by prompt index, not by scroll offset, so they stay a fixed pitch however long the prompts are.
- **No new wire types.** A mark is `{ index, id, label }` derived from `store.timeline`; nothing crosses
  the protocol boundary.
- **Frozen ticks are a client change only.** The engine route stays because the agent flow uses it; the
  panel simply stops calling it. Removing the route would break the documented `POST .../tasks/tick`.

## What "done" means overall

- `npm run verify` passes from the worktree.
- All three features observed in the Electron window (`npm run app`), not just the browser.
- `main` gets one landing, and the branch is pushed to `origin` afterwards.
