# Session artifacts: a right-hand tab of what the session produced

## Goal

A session can decide that something it wrote deserves to be kept in front of the user (a report, a plan, a spec, an
analysis, a summary) and publish it as an **artifact**. The session view gets a collapsible **Artifacts** tab on its
right edge that lists those artifacts and lets the user open and read one with a click, without leaving the chat.

This is not the folder-level "Artifacts" tab (the file browser of the repo). It is per session, and only holds what
that session chose to publish.

## Decisions

- **Backend.** PI sessions only, like the plan tools: Copilot sessions cannot be given our tools, so
  `capabilities.artifacts` is false there and the tab is hidden. (Said plainly in the final report.)
- **Two ways to publish**, one tool, `publish_artifact`:
  - `content` (+ optional `filename`): the app stores it as a file under the data folder
    (`artifacts/<sessionId>/<id>.<ext>`), so it never pollutes the repo.
  - `path`: an existing file inside the session's folder is listed as an artifact (read live, so edits show).
  - Publishing again with the same `id` (or the same title) updates it in place and marks it updated.
- **State.** The list lives in the session meta file (`artifacts`), next to `plan`. Content is read on demand, never
  sent through the event stream. A new `artifacts` event carries the list, like `plan` does.
- **Reading.** Markdown renders (the shared `Markdown` component, mermaid and highlighting included); anything else
  shows as monospace text. Binary files and files over the read cap say so instead of failing.
- **User control.** The user can dismiss an artifact (a stored one is deleted, a referenced file is only unlisted;
  the repo file is never touched).

## Steps

1. `packages/protocol`: `SessionArtifact`, `ArtifactContent`, `artifacts` on `ChatPayload`, the `artifacts` event,
   `BackendCapabilities.artifacts`.
2. Engine `artifacts.ts` (pure rules: sanitising, ids, filenames, kind) with unit tests; `paths.sessionArtifacts`.
3. `SessionHost`: meta field, publish/list/read/remove, event, cleanup on delete, capability flag, tool bridge.
4. `pi/tools.ts`: `publish_artifact` tool; `ARTIFACT_GUIDANCE` in `prompts.ts` (PI only); tests script it with the mock
   provider's `[call publish_artifact {...}]`.
5. Routes: `GET /api/sessions/:id/artifacts`, `GET .../artifacts/:artifactId`, `DELETE .../artifacts/:artifactId`.
6. Desktop: store state (`artifacts`, reset, event, chat payload), `SessionArtifacts.svelte` panel (edge tab with a
   count and an "updated" dot, list on top, reader below, resizable, open/closed remembered), mounted in the
   Sessions tab of `ScopePage`.
7. `npm run verify`, then look at it running (browser dev server, and the desktop window for the shell).

## Done when

- `npm run verify` passes, including new unit tests and an integration test that publishes through the mock model.
- In the running app: a session that publishes an artifact shows it in the right tab with a badge; clicking it renders
  the content; updating it refreshes the reader; dismissing removes it; a Copilot session shows no tab.
