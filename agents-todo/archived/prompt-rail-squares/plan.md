# prompt-rail-squares

## Goal
The prompt-jump rail (`PromptRail.svelte`) spreads thin ticks over the full chat height, which looks odd.
Make each mark a small square showing the prompt's number, packed close together in one compact column.

## Steps
1. `PromptRail.svelte`: render the 1-based prompt number inside each button.
2. `workspace.css`: square buttons, small gap, rail is a centred, scrollable stack (no even spreading).
3. Keep the hover tooltip with the prompt text and the active highlight.

## Done
- Rail shows numbered squares close together; active one is highlighted; hover shows the prompt text.
- `npm run check` passes; looked at in the running app.
