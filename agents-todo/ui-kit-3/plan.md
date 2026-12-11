# ui-kit-3

## Goal
Add Input, Textarea and Field (label + control + hint) to the UI kit, migrate the raw `<input>` / `<textarea>` / `hl-field` labels, and forbid the raw forms in the guard test.

## Steps
1. Survey raw inputs, textareas and field wrappers.
2. Build Input, Textarea, Field.
3. Codemod text-like inputs and textareas; hand-migrate fields.
4. Guard test, README, check, unit, visual check, land.

## Done when
No raw text `<input>` / `<textarea>` outside lib/ui (checkbox/radio/file/range stay native, listed), checks green, landed.
