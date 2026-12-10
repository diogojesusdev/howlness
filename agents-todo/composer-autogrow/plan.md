# composer-autogrow

## Goal
The prompt input (`Composer.svelte`) grows with what the user types or pastes, so all of the text is visible
without an inner scrollbar, up to a cap tied to the window height.

## Cause
The resize `$effect` only read `area`, never `text`, so it ran once at mount and never again. A scoped
`max-height: 40vh` and a JS cap of 40% of the window also limited it more than needed.

## Steps
1. Make the resize re-run when `text` changes (typing, paste, "edit and resend", clearing after send).
2. Re-measure when the textarea width changes (window or panel resize rewraps the text).
3. Cap at 70% of the window height (JS and CSS agree); only past that does it scroll.
4. `npm run check` and unit tests; look at it in the app.

## Done
- A long single line that wraps, and multi-line input, show fully with no scrollbar.
- After sending, the box returns to one row.
- Resizing the window re-fits the height.
