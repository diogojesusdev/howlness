# Fix: UI still shows PI / OpenRouter models after switching to Copilot

## Problem
After choosing "GitHub Copilot CLI" in Settings the top bar still says `PI`, and sessions
still offer OpenRouter models.

## Cause
- The top-bar runtime chip shows the open session's backend (an old OpenRouter session), even on the Settings tab.
- The model picker always lists the catalog of the *selected* backend, whatever backend the open session runs on.
- A draft keeps the model it had before the switch.

## Steps
1. Top bar: show the selected backend; add a second chip when the open session runs on a different one.
2. Engine: `/api/models?backend=` returns the catalog of a given backend.
3. Store: keep a catalog per backend; the picker uses the open session's backend catalog.
4. Store: reset the draft's model when the backend changes.

## Done
- Switching backend updates the top bar immediately.
- An old session lists its own backend's models; a new draft lists the selected backend's.
- Unit tests and `npm run check` pass.
