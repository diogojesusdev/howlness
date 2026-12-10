# files-tree

## Goal
On OpenSpec workspaces the Files tab shows the real repo tree, filtered to what matters, with M/A/D marks against
the branch base, instead of the separate CHANGE / CHANGES boxes.

## Plan
- Engine: `GET /api/scopes/:id/branch-changes` -> `{ base, files: [{path, status M|A|D}] }` (merge-base with the default branch, working tree and untracked included; base null = no marks).
- UI (Artifacts.svelte, OpenSpec folders only, filter empty): tree of the open change's `openspec/changes/<id>/` files + every changed file (deleted ones included, struck through) with parents expanded, plus root-level files. Amber M, green A, red D; folders holding changes get a dot.
- Filter box and reload stay (the filter searches the whole folder). Validate / Settings / Memory stays as one entry in the rail.
- Other folders keep today's behaviour.

## Done
Verified on a branch with M, A and D files; landed on main.
