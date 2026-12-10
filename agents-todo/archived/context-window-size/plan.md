# Context window size

## Goal
Let users choose the context window in the composer for PI and Copilot CLI sessions.

## Steps
1. Trace model capabilities, composer preferences, session persistence, and both backend adapters.
2. Add a supported context-size choice and carry it through creation, updates, and resume.
3. Add focused regression checks and inspect the desktop UI.

## Done
The chosen context size is saved and applied by each backend, unsupported choices fail clearly, and the work is landed on main.

## Outcome
Added model-bounded PI token choices and advertised Copilot context tiers, with saved session preferences,
resume wiring, explicit errors, and updated context metrics. Focused unit/API checks and the real Electron
window scenario passed with deterministic providers. Live provider requests were not made.
