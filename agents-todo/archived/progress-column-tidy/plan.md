# Change progress column: tidier Code row, reviewed files, inline editor

## Goal

The Change progress column (left of the chat in an OpenSpec folder) shows less, grouped by repo, and the change's
files can be read, edited and ticked off as reviewed in one place. Asked by the user on 2026-12-10.

## Steps

1. **Envs under their repo.** The Local and Feature env services (and the links that start from them) are listed under
   the repo they belong to in the Code row, not in a separate Environment block with Local / Feature env tabs. The
   env-wide buttons (Runbook, Start all, Find deployment, Cluster settings, Link services) stay as one compact toolbar.
   Services that match no repo are listed under "Other services".
2. **No Code reviews list** in the column. The review documents stay readable elsewhere (Checks, the review folder).
3. **PR status under its repo, compact.** One short line per repo, shown only when its pull request has open review
   comments or failing checks (count of comments, count of failing checks, Triage). No line when there is nothing to
   do. The store's PR goes under "this folder" / the branch line. Detail stays in the Source control tab.
4. **Reviewed files.** Each chip in the 📄 Files row has a reviewed tick the user sets for themself, remembered per
   folder, change and file on this machine. A file edited after it was ticked shows "changed since review". The file
   overlay has the same toggle; the Files button shows `reviewed/total`.
5. **Wider, taller file overlay**, and **one inline WYSIWYG surface** that is both viewer and editor (TipTap with
   Markdown in and out, as My Notes): no Edit toggle, no textarea, no reset of the text when the file is reloaded while
   there are unsaved edits. Save / Ctrl+S, the etag conflict choice stays. Non-Markdown files stay a plain text editor.

## Done means

- `npm run verify` passes; the repo/service/PR grouping is unit-tested.
- Looked at in the running app (dev:fake) and the Electron window: Code row grouping, Files ticks, overlay size and
  inline editing with save.
