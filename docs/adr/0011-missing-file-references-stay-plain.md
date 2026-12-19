# ADR-0011: A file reference that does not exist stays plain code or text

- **Status:** Accepted
- **Date:** 2026-12-19
- **Sources:** commit `7ed13b11` "Only link file references that resolve to an existing file" (2026-12-19); [`docs/UX.md`](../UX.md) §5 "A file reference that does not exist stays plain text"

## Context

Rendered agent output turns a path written as inline code (`docs/HOSTED-ENGINE.md`, `src/a.ts:10-20`) and a local
markdown file link into an internal file link (accent, dotted underline, `data-hl`, hover card via `readSnippet`,
click via `openInternal`). Any inline path with a folder or a line number became a link whether or not the file
existed; a reply mentioning `docs/HOSTED-ENGINE.md` rendered as a link whose hover card said "File not found.", and
clicking it ended in an error toast.

## Decision

A file reference in rendered output is a link (anchor with `data-hl`, or a button in a `howl-refs` block) **only when
the path resolves to an existing file by the same rules the hover card and the click use**: the scope folder (dot
folders and ignored dirs included), the OpenSpec code repos of the session's change, a file linked from the session's
own state folder, a unique suffix match, or an explicit outside path (absolute, `/`, `../`, `file://` — openable in
VS Code when the file is there, even when its preview is unavailable or the name looks sensitive).

- Nonexistent: inline code stays plain `<code>` (no anchor, no accent underline, no `data-hl`, no hover card); a
  markdown file link renders its label as plain text; a `howl-refs` file item is a plain label, not a dead button.
- Pending or unknown counts as absent until confirmed, so a missing file is never briefly clickable; a path listed in
  the scope's file index links at once and is re-checked against the engine.
- Existence is answered in one batch by `POST /api/scopes/:id/file-refs` (no file content reads), cached 30 s for an
  existing file and 1 s for a missing one so a file written during the session becomes a link on the next render and a
  deleted one stops being a link after its answer is re-checked. The answer generation is part of markdown's render
  cache key, and a reactive store redraws mounted messages when an answer arrives.

## Why / alternatives considered

A link that opens nothing misleads ("things that look like links are links" presumes they lead somewhere). The scope's
file index alone cannot prove absence (it skips dot folders and ignored dirs, is capped, and is fetched once); a
per-link request would stampede the engine while streaming. Batched checks with a short TTL give the same resolution
as hover/click without content reads. Rejected: dropping all file links (loses a useful affordance), leaving broken
links with a "not found" card (the bug), and optimistic links that vanish (a missing file must never be clickable).

## Consequences

- The rule is in `docs/UX.md` next to "Things that look like links are links"; `renderMarkdown` takes an optional
  existence lookup and stays pure/synchronous (no lookup keeps the old rendering for unit tests).
- Bare names without a folder (`PromptEditor.svelte`) still resolve through the once-per-scope file-name index; a file
  created mid-session under a bare name becomes a link only when that index reloads.
- Hover and click remain the source of truth: a new preview/open source must be added to both the engine resolver and
  the UI chain, or a link would appear for something the card cannot show.
