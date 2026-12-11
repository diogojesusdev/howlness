# A clear mark for a finished session in the rail

## Goal
A session that finished its last turn shows nothing where the status dot sits, so in the rail (and in the
orchestrator's launched list, a change's cards and "Related sessions") a done session reads the same as one
that was never used. Give "finished" its own mark: a check in the quiet green (`--ok`) in the dot's slot.

## Steps
1. `lib/orchestration.ts`: `sessionMark(session)` — `needs` / `running` / `failed` from `launchedState`, `done`
   when it is idle with `lastTurnEndedAt` set, `''` before it ever ran. One source of truth for every status mark.
2. `theme/workspace.css`: `.ws-status.done` draws a check instead of a dot (CSS, so every call site keeps its
   markup and only the class changes).
3. Use it where a session's mark is drawn: `ScopeRail.svelte` rows, `openspec/sessionList.ts` cards
   (`RailRowInfo.dot` gains `done`), `LeadCard.svelte`, `LaunchedSessions.svelte`, `RelatedSessions.svelte`.
   An interrupted session now shows the red failed mark everywhere (the rail rows used to show nothing).
4. Unit tests: `sessionMark` in `orchestration.test.ts`; update the dot expectations in `sessionList.test.ts`.

## Done
- A finished session shows a check in the rail, the cards, the launched list and related sessions; running,
  needs-you and failed are unchanged; a session that never ran still shows nothing.
- `npm run check` and the desktop unit tests pass; the rail was looked at in the running app.
