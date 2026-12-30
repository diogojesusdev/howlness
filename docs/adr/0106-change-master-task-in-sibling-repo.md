# ADR-0106: A Change Master's task in a sibling repo stays in that repo but is grouped under the change

- **Status:** Accepted
- **Date:** 2026-12-30
- **Sources:** the user's report and screenshot of loose Change Master tasks in a sibling repo of multi-repo workspace "VP" (session `464f7897-e9b0-45a4-9d69-1656574d8baa` launched by Sprint 127452's Change Master), and the user's decision after being asked; ADR-0062, ADR-0087, ADR-0105; `apps/engine/src/sessions.ts`, `apps/engine/src/features/openspec/index.ts`, `apps/engine/src/pi/tools.ts`, `apps/desktop/src/lib/sessionIndex.ts`, `apps/desktop/src/lib/components/ScopeRail.svelte`

## Context

A Change Master drives a change in an OpenSpec workspace, but the work it delegates may live in another repo of the same multi-repo workspace (for example, a UI fix in `vehicle-planning-ui` while the change's OpenSpec store is `vehicle-planning-specs`). `start_session` takes a `repo` pointing at a sibling repo, and the session works there with its own worktree and git rules. ADR-0087 §3 deliberately did not tag such a session with the change because "another repo's rail has no such change", so the desktop rail drew it as a loose top-level row under the sibling repo, not under the Change Master that owns it.

The user reported those loose rows and asked for Change Master tasks in a sibling repo to be attached to the change instead. When asked whether the session should move to the Change Master's workspace or stay in the target repo, the user chose: keep the session working in the target repo (its scope stays the target repo), but attach it to the change and list it under the Change Master in the change group, not as a loose row in the sibling workspace's list.

## Decision

1. **Engine tag.** The engine tags a session a Change Master starts with `start_session` with `{ change, stage: null }` when the target scope is the change's own scope **or another repo of the same multi-repo workspace**. The session keeps the target scope (`scopeId`), its worktree and its git rules. A target outside the Change Master's multi-repo workspace is still refused by `start_session` and never tagged.
2. **Desktop rail.** The rail files such a session under the Change Master's change group in the Change Master's scope, pinned with the change's non-stage tasks, and not in the sibling workspace's own session list. This also covers older untagged tasks launched by a Change Master (identified by `launchedBy`), and sub-agents follow their spawner. Opening the row opens the session in its own repo scope. Its change also counts for the master's scope's waiting/question marks.
3. **Prompt guidance.** The Change Master's `start_session` guidance tells it to pass `repo` when the task's code is in another repo of the same multi-repo workspace, and says the task still shows under the Change Master and its change. The `repo` parameter description says the same. This stays consistent with ADR-0062: `repo` remains the tool for a session on the workspace hub and for a Change Master's sibling-repo task.
4. **Scope-keyed OpenSpec features.** The tag on a cross-repo task is an association and rail marker, not an OpenSpec stage. Downstream features that key on `(scopeId, change)` keep using the target scope's own OpenSpec root when it has one: prompts, OpenSpec tools, writable change dirs and finished-turn digests apply to a tagged session only when that scope's OpenSpec root actually hosts the change. Otherwise the task behaves as an ordinary session in its repo (store note or no change tools, no change digest) while still reporting to its Change Master; a stage-less task report is labelled "The task session", while the Change Master itself stays "The Change Master". Stage gates, checks, next steps, change asks, change log, stage tooling and cost totals remain scoped to the change's own OpenSpec workspace and do not include cross-repo tasks; their cost stays with the target repo's workspace totals.
5. **Supersedes ADR-0087 §3** ("A session started in another repo of a multi-repo workspace is not tagged") and its Consequences line "A session started in another repo's workspace is not in the change group". The rest of ADR-0087 stands.

## Why / alternatives considered

The user chose keeping the session's scope because the work belongs to the target repo: it needs that repo's worktree, git rules and workspace totals. Attaching it to the change through the tag and the rail gives the Change Master a single place to find its tasks without moving the work. The alternative — changing the session's `scopeId` to the OpenSpec workspace — was rejected because it would break where the work runs and which repo's git rules apply. Leaving the loose row was rejected because the task is controlled by the Change Master and should be found under it.

## Consequences

- A Change Master's sibling-repo task is visible under its change on the rail, and opening it shows the task in the target repo's workspace.
- Older untagged tasks a Change Master launched are grouped under the change too; the engine only writes the tag for new sessions.
- Cross-repo tasks do not appear in the OpenSpec panel's stage list, change asks, change log, next-step graph or change cost totals; if that is needed later, those features must resolve the owning OpenSpec scope from the master instead of assuming the session's `scopeId` hosts the change.
- No tag or grouping crosses unrelated workspaces.
- The rail rule is recorded in `docs/UX.md`.
