# Orchestrator UI polish

## Goal

Make orchestrator sessions and their children easier to tell apart and move between, and tidy the session header
and menu.

## Steps

1. **Orchestrator badge.** In the session header, replace the `Orchestrator` chip in the meta row with an
   accent-coloured badge (icon + label) next to the title, plus a tinted header edge. Normal sessions show nothing.
2. **Runtime mode in the top bar.** Drop the `Copilot` chip from the session header; show the active session's
   runtime (Copilot or PI) next to the engine indicator in `TopBar.svelte`.
3. **One Clear item.** Replace "Clear view" and "Clear and forget…" in the session `…` menu with "Clear…", which
   opens a modal: "Clear view" (history kept), "Delete history" (destructive), Cancel. Reuse the existing logic.
4. **Orchestrators first in the rail.** In the repos/folders tab, orchestrator sessions sort to the top of their
   group whatever the sort order (`railGroups.ts` + tests).
5. **Back to orchestrator.** A session started by an orchestrator (`launchedBy`, already on `SessionSummary`) shows
   a "Back to orchestrator" button above the prompt box that opens the parent.

## Done means

All five work in the app, unit tests cover the rail order and the parent lookup, `npm run verify` passes, the
branch has landed on `main`.
