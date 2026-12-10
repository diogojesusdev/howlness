# files-editor

Goal: one editing approach in Files and the Runbook.

1. Files: every open file is the editor (no Edit/Preview mode). Markdown uses the same live-rendered editor as the
   OpenSpec artifacts (`ArtifactDoc` / `MarkdownSurface`); other files use the code editor with highlight.js
   syntax colours. The file header (path, unsaved, Save, Discard) is sticky.
2. Runbook button opens RUNBOOK.md in that same editor (new `PUT env/runbook`, etag-guarded) instead of a read-only overlay.
3. Tree: file icon and name tinted by file type (`fileTypes.ts`); M/A/D colours keep priority.

Done: unit test for the type map, checked in the browser dev server, landed on main.
