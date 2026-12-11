# Rich reference chips + structured change-master status

Two changes, built in sequence on this branch.

## Part 1: reference chips in agent output

**Problem.** Agents write Jira keys, PR numbers and OpenSpec task numbers ("task 10.3") as plain text.
They should render as small chips with an icon. Hovering shows the title (PR title, PBI title, task text).
Clicking opens the web page (PR, Jira) or the file in the Files tab (task).

**Design.**
- Syntax the LLM can use, as ordinary markdown links with the `howlness:` scheme (plain text when not interpreted):
  - `[SPRINT-1](howlness:jira/SPRINT-1 "PBI title")`
  - `[#21](howlness:pr/owner/repo/21 "PR title")` (optional host first: `howlness:pr/host/owner/repo/21`)
  - `[10.3](howlness:task/<change>/10.3)` or `howlness:task/10.3` (the session's change)
- Auto-linkify without LLM help: GitHub PR URLs, Jira `/browse/KEY` URLs, Jira keys with a known prefix
  (the session change's key, keys already seen) and `task N.M` when the session has a change.
- Hover card (custom, not native `title`): type icon, title, PR state/draft/checks, task text + done state.
  Lookups are lazy and cached. PR: new engine route over `gh`. Task: new engine route over the change's `tasks.md`.
- Jira: no API in the engine. Titles come from the link title the LLM wrote, from the change's own title,
  and are cached client-side. `Settings.jiraBaseUrl` (optional) builds the web link for bare keys.
- Click: PR/Jira open externally; task opens the Files tab at the task's line when the file is inside the scope folder,
  otherwise the change page.
- `RICH_GUIDANCE` documents the syntax. Update the "Jira chips dropped" notes in `docs/`.

**Done when.** Unit tests for the href parser and linkify pass; chips render with icon and hover card in the browser dev app;
`npm run check` is clean.

## Part 2: change-master status

**Problem.** "Give me a status update on this change" returns a prose paragraph. Expected: per-PR structured status
with only the relevant facts (new comments from X, CI failing, local unpushed work), built from reading more of the specs.

**Design.**
- New engine report builder + route `GET /api/scopes/:id/openspec/changes/:change/report` returning a `ChangeReport`
  (protocol type): tasks progress, review verdict, apply gate, per-repo PR state, CI failures,
  comments from others after the last push, unresolved threads, local state (uncommitted, unpushed, behind,
  wrong branch, missing worktree, no PR), uncommitted change files, waiting sessions.
- New rich block `mai-status` (`change: <id>`): the UI fetches the report live and renders attention flags only;
  healthy repos collapse to one "all good" line.
- Extend the `openspec_status` digest with PR/CI/local data and ready-made chips.
- Rewrite `changeMasterInstruction`: for status questions read tasks, verify/review, delta specs, cross-check, then answer
  with a `mai-status` block, a short verdict, blockers as chips and what could not be verified.

**Done when.** Report builder + digest tests pass; `mai-status` renders in the browser dev app against the mock model;
`npm run check` is clean.

## Landing
Archive this folder to `agents-todo/archived/` in the branch, then `node scripts/worktree.mjs land rich-refs-change-status --wait`.
