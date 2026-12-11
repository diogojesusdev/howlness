# Preselect the last used model

Goal: model/effort pickers start on what the user last actually used, not a fixed default.

Steps
1. Protocol: `Settings.lastUsed` = per-backend `{ model, thinking }`.
2. Engine: remember it when a session starts, a user message is sent, or a session's model/effort is changed. New-session fallback order: explicit input > Settings preset (`defaultModel`, optional) > last used (per backend) > agent preset > built-in.
3. Desktop: one resolver (`lib/lastUsed.ts`) used by the new-session draft, AI review dialog and OpenSpec stage dialog: explicit pick > session > Settings preset > last used > built-in; a remembered model missing from the catalog falls to the next candidate.
4. Settings: `defaultModel` becomes an optional "Always start on" (empty = last used); wording updated.
5. Unit tests for the resolution order; verify in `dev:fake`.

Done: verify green, checked in the running app, landed.
