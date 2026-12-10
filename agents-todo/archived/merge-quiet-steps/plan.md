# merge-quiet-steps

## Goal
The chat had two overlapping controls: a footer "quiet / verbose" toggle (hides reasoning, successful reads,
compactions, next-steps rows) and a header "Expand / Collapse steps" button (folds the agent's work between prompts).
Replace them with one cycling "view density" control.

## Design
One setting, three levels, cycled from the footer button:
- **quiet**: noise filtered out AND every step group folded: conversation and results only.
- **normal** (default): noise filtered, groups folded except the latest turn (today's default behaviour).
- **detailed**: nothing filtered (reasoning, reads, etc.) and every group expanded.
Clicking one group's header still overrides locally. Stored in localStorage `howlness.density` (the same place the old
`howlness.verbose` lived: it is a per-browser reading preference).
Migration: old `howlness.verbose = '1'` -> `detailed`; anything else -> `normal` (the old default look). Old key removed.

## Steps
1. Replace `verbose` + `foldAll` state in `ChatView.svelte` with `density`; derive filter and fold from it.
2. Remove the header Expand/Collapse button and the old footer toggle; add the single cycling button.
3. Check typecheck + unit tests, look at the UI, land.

## Done
One control works end to end, old controls and dead code gone, landed on `main`.
