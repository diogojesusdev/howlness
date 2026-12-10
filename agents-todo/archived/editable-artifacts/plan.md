# Editable artifacts: edit what the agent published, and files, in place

## Goal

Every text artifact in a session's Artifacts tab (markdown, code, HTML, JSON, plain text…) can be edited inside
howlness: an **Edit** mode with a code-editor style text area, **Save** / **Cancel**, a dirty marker and **Ctrl+S**.
Saving writes through the engine; the reader refreshes. Binary, missing and truncated artifacts stay view-only.

A save never silently overwrites a file the agent changed since it was opened: the engine compares a content hash
(etag) and refuses with 409; the user then chooses to load the version on disk or overwrite with theirs.

## Decisions

- **Editor.** A small shared `CodeEditor.svelte`: monospace textarea with a line-number gutter, Tab indents,
  Ctrl+S saves, Escape cancels. No new dependency: CodeMirror/Monaco would add weight for no real gain here, and
  the OpenSpec docs already use the same textarea approach. Markdown is edited as source (with the rendered view
  one click away), so a save writes exactly what the user typed.
- **Conflict guard.** The same etag scheme as the OpenSpec editor (`sha1` of the file bytes): the read returns
  `etag`, the write quotes it, a mismatch is a 409 carrying the current etag, `force: true` overwrites.
- **Write route.** `PUT /api/sessions/:id/artifacts/:artifactId` with `{ content, etag, force? }`. The file is
  resolved from the artifact record, never from the request: a stored artifact inside
  `artifacts/<sessionId>/<artifactId>/`, a file artifact inside the session's working folder (`safeJoin`), so a
  tampered meta path is refused too. A user edit does not bump `revision` (that counts the agent's publishes).
- **Other places, and why:**
  - **Folder Artifacts tab file editor** (where file links in chat open, via `openInternal`): it already edits, but
    blind. It gets the same editor component, Ctrl+S, and the etag guard (`GET /api/scopes/:id/file` returns
    `etag`; `PUT` accepts `etag` / `force`; without `etag` it behaves as before, so nothing else breaks).
    This covers plan files, notes in the repo, specs, any text file the agent wrote.
  - **Not changed:** OpenSpec documents (already edit in place with the same guard), My Notes (already an editor),
    the session todo plan (structured, not a file), `TextOverlay` (generated review/log views, editing makes no
    sense), code blocks in chat messages (`RichCode`: a quoted excerpt; the file opens in the folder editor).

## Steps

1. Engine: `etag` on `readArtifactFile`, `artifactFile()` resolving and confining the path, `writeArtifactFile()`
   with the etag check; `SessionHost.writeArtifact`; the PUT route. Scope file read/write get the etag too.
2. Protocol: `etag` on `ArtifactContent`.
3. Engine unit tests: path escape refused (stored and file), conflict 409, force overwrites, binary refused.
4. Desktop: `CodeEditor.svelte`; Edit mode in `SessionArtifacts.svelte`; the folder editor switched to it with the
   guard. Unit test for the editor's pure helpers.
5. `npm run verify`, look at it in the dev server and the Electron window.

## Done when

- Editing and saving an artifact works in the Electron window; a conflicting agent write is caught and offered.
- `npm run verify` passes; landed on `main`.
