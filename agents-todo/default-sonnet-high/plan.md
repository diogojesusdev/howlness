# Default new sessions to Sonnet 5.5 and effort high

## Goal
The model picker shows the literal word "default" when no model is set. A new session should instead start on
Sonnet 5.5 with effort `high`.

## Steps
1. `apps/desktop/src/lib/store.svelte.ts`: when the stored default model is unset, a new draft picks the Sonnet 5.5
   entry of the model catalog (OpenRouter and Copilot ids), falling back to the old behaviour if it is not listed.
   Also fill the model once the catalog loads for a draft that has none.
2. `apps/engine/src/config.ts`: `defaultThinking` becomes `high`; a settings file that still holds the untouched
   `medium` + no default model is migrated to `high`.
3. `apps/engine/src/pi/runtime.ts`: prefer Sonnet 5.5 in `defaultModelReference`.
4. Unit test for the model matcher.

## Done
`npm run verify` passes; a new session's pickers read `sonnet 5.5` / `high`, not `default` / `medium`.
