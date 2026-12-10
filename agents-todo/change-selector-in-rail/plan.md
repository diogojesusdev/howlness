# Change selector in the Workspaces rail

## Goal
No "+ New change" button and no setup step. The user picks the current change on the workspace card in the left
rail, and creates new ones by talking to the workspace orchestrator.

## Stage 1 (this branch): UI only
1. A "Change" row on the workspace card (`ScopeRail.svelte`): open changes first, then archived ones tagged
   "archived". It drives `progressView` (shared with the progress column).
2. A pinned "+ New change…" entry that opens the workspace orchestrator composer pre-filled with
   "Create a new OpenSpec change: ".
3. Remove "+ New change", the dropdown and `NewChangeDialog.svelte` from `ChangeProgressColumn.svelte`; the
   empty state says to ask the orchestrator.
4. Compact orchestrator cards in the rail (icon, name, state dot).

## Stage 2 (next branch, `change-master`)
Worktree-aware change list, `openspec_new_change` tool (Jira lookup, slug fallback, branch + worktree in the
store repo), Change Master session per change, "Start Propose now" modal, "Move to a branch" for legacy changes,
cleanup after Archive.

## Done when
- The progress column has no selector and no new-change button.
- The rail card switches the change and the progress column follows.
- `npm run check -w @howlness/desktop` and unit tests pass; checked in the browser dev server.
