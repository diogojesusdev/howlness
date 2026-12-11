# Fix repository search in the PR review Add form

## Goal
Typing in the "Browse repositories" filter must narrow the list to matching repos.

## Cause
Since the Input migration, `SearchSelect` reports the filter text via `oninput` reading the bound `query`,
which can still hold the previous keystroke (listener order between `bind:value` and the spread handler).
The engine search therefore runs one keystroke behind and the list never matches what is typed.

## Steps
1. Read the typed text from the event target in `SearchSelect`.
2. Add a unit test that typing reports the full text to `onsearch`.

## Done
The test passes, desktop checks pass, the change is landed on `main`.
