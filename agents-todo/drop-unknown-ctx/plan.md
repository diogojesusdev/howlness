# Drop unknown context size from model pickers

Goal: Copilot models have no known context window, so pickers showed "ctx ?". Show context size only when known.

Steps: omit the ctx text in Pickers.svelte and SettingsPage.svelte when contextWindow is null.

Done: no "ctx ?" anywhere in the model picker; known sizes still shown; `npm run check` passes.
