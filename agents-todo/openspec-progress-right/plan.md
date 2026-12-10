# OpenSpec progress on the right

## Goal

The "Change progress" side bar of an OpenSpec folder's Sessions tab is renamed "OpenSpec progress" and moves from
the left of the chat to its right.

## Steps

1. Rename every user-visible "Change progress" / "CHANGE PROGRESS" string (header, collapsed strip, tooltips,
   aria labels, retro hint) to "OpenSpec progress". Update docs, comments and e2e specs that name it.
2. In `ScopePage.svelte`, render `ChangeProgressColumn` after the chat pane (and after the artifacts panel).
3. In `ChangeProgressColumn.svelte`, put the resize handle on the column's left edge (dragging left grows it, so
   `invert`), and mirror the collapse button, strip arrow and border so they face the chat.

## Done

- The column is on the right of the chat, collapses to a strip on the right edge, and resizes from its left edge.
- No "Change progress" text is left in the UI, docs or e2e specs.
- `npm run check` and the unit tests pass; the e2e specs that find the column by its text still match.
