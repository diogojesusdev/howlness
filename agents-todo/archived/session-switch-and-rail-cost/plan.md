# Session switching: plan folded, cached chat, honest footer, workspace spend

Goal: four small UI fixes that all come from one complaint — switching sessions is disruptive and the numbers
around the chat are not about the chat you are looking at.

## 1. The plan/todo panel starts folded

`PlanPanel` re-opens itself with `hasPlan && !seen`, so every session you open shows its goal and todo list
expanded. A session should open folded: the bar already carries the objective, its status and `done/total`, so
the body is one click away and the conversation gets the space.

- Remove the auto-open effect; on a session switch the panel is closed (`open = false`).
- Keep the bar and its one-click expand.

Done when: opening a session with an existing plan shows the bar only, and clicking it shows the plan.

## 2. A cached conversation when you switch back

`selectSession` calls `resetChat()` (empty timeline, empty metrics) and only then awaits `GET /chat`. For a
moment the chat shows "Start the conversation" and the footer shows zeros; the real conversation then pops in,
and the scroll position is gone. Coming back to a session you just looked at should be instant.

- Keep a per-session in-memory snapshot of the chat payload (timeline, metrics, plan, questions, approvals,
  subagents, queue, steering) in the store.
- Leaving a session stores its snapshot; selecting one restores its snapshot synchronously before the refresh,
  so nothing blanks. The refresh still runs and replaces it (that is how a background turn's work shows up).
- The cache is small and bounded: only recent sessions, dropped when the session is deleted/forgotten.

Done when: switching A → B → A shows A's conversation at once, with no empty card or zeroed footer in between,
and a session that changed in the background is still refreshed.

## 3. The footer is about the open session only

`case 'usage'` in `Store.apply` adds the event's tokens and cost to the selected session's `metrics` without
checking `event.sessionId === this.sessionId`. Any other session that reports usage (e.g. one still running, or
its own turn finishing while the user types a prompt) moves the footer of the open session.

- Only the selected session moves the footer; the event still updates its downline (the session summary).
- Same audit for other cases that touch the visible chat state.

Done when: usage from another session changes only that session's summary, never the open chat's footer.

## 4. The workspace row shows what the workspace has cost

The rail's workspace row shows name, status and sub-agent count, but not spend; the chat header and the scope
header do. Show the workspace's total dollar spend next to the row, to cents (`$1.23`), with a hover that says
what it covers (every session of the workspace, including finished and archived ones).

- One store helper sums a scope's spend; the scope header uses it too, so the two numbers agree.
- Hidden at zero.

Done when: the row shows `$` with two decimals for a workspace whose sessions spent money, and matches the
scope header total.

## Checks

- `npm run check -w @howlness/desktop` and desktop unit tests.
- The running app (`npm run dev:fake` on this worktree's ports) with the `ui_*` tools: folded plan, instant
  switch back, footer driven only by the open session, rail cost shown.
- `node scripts/worktree.mjs land session-switch-and-rail-cost --wait`.
