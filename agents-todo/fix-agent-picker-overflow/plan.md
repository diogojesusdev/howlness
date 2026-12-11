# Fix agent picker overflow

## Goal
In `SearchSelect`, long option hints (agent descriptions) are `flex: none`, so they push the label out of view and
the list scrolls horizontally. Options must stay readable with no horizontal scrollbar.

## Steps
1. Long hints (> 24 chars) render on their own wrapped line under the label; short hints stay right-aligned.
2. The list never scrolls horizontally (`overflow-x: hidden`).
3. Run desktop svelte-check and look at the picker.

## Done
Agent picker shows name plus wrapped description, no horizontal scrollbar; model pickers look unchanged.
