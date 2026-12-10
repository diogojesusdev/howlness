# Skills picker: multi-select with checkboxes

## Goal
Skills can be picked several at a time, but the dropdown closes after each click.
Show a checkbox per skill and keep the dropdown open until the user clicks outside it.

## Steps
1. In `apps/desktop/src/lib/components/Pickers.svelte`, add a checkbox to each skill row and to "Automatic".
2. Selecting a skill saves the pick but does not close the dropdown. Other pickers keep closing on select.

## Done
- Clicking skills toggles their checkboxes and the list stays open; clicking outside closes it.
- `npm run check` passes.
