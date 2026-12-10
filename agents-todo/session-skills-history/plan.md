# Skills history on the session's top bar

## Goal
The session header should show which skills the session loaded and when. The engine already records `skillUses`
(`GET` via `store.sessionSkills`); only the rail has a grouped panel.

## Steps
1. `ChatView.svelte`: a "Skills N" button in the header actions (only when the session used skills).
2. Clicking it opens a simple list, newest first, one row per load: skill name and local HH:MM (`fmtClock`).
   Closes on outside click or Escape. No engine change.

## Done
- The list shows every recorded load, sorted by time, with the user's local hour and minute.
- `npm run check` passes.
