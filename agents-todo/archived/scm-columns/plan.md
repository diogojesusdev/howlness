# scm-columns: one column per repo in Source control

Goal: the workspace "Source control" tab shows each repo of the active OpenSpec change as its own vertical
column (side by side, each scrolling on its own, with branch, status, ship button and PR comments).

Steps
1. Engine: `GET /api/scopes/:id/openspec/changes/:change/git` (status + PR per target repo dir);
   `dir:<path>` checkout keys for the PR-comment routes; `cwd` on session create so "Commit & push"
   runs in the change's worktree.
2. Desktop: `ScmColumn.svelte` (one repo) and `SourceControl.svelte` as a row of columns. One repo = full
   width, several = equal columns with horizontal scroll when narrow, no active change = the workspace's own repo.
3. Remove the repo list / switcher layout.

Done: verified in the running UI with a multi-repo change, landed on main.
