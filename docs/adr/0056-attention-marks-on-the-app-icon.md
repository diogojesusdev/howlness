# ADR-0056: The app icon shows what needs the user: waiting, unread and working

- **Status:** Accepted
- **Date:** 2026-12-28
- **Sources:** user request in the Workspace Master session (2026-12-28); ADR-0004 (shell and page boundary); ADR-0036 (top bar attention); `docs/UX.md` (attention, "the session in front is never new")

## Context

The user works with several sessions and has the window behind other apps. GitHub Copilot marks its icon when a session
works and counts finished chats; howlness only changed the tray tooltip (`setCounts(waiting, running)`) and sent a
desktop notification. Nothing marked the taskbar button or the Dock icon, so a question could wait unseen.

## Decision

- One bridge call, `setAttention({ running, waiting, unread })`, replaces `setCounts`. The page counts; the shell draws.
  - `waiting`: the top bar's "Needs you" entries that wait on an answer or a tool permission.
  - `unread`: sessions that finished and the user has not read (the rail's unread mark; archived and hook sessions left out).
  - `running`: the top bar's running count.
- Windows: one taskbar overlay. A waiting session shows an amber question mark (`?`, or `?2`); with none waiting, unread
  shows a red count. Waiting wins because it blocks work. The overlay's description lists all three numbers. Working shows
  as an endless progress bar on the taskbar button.
- macOS: the Dock badge says `?2 · 3` (waiting, then unread); working is the same progress bar.
- Linux: the launcher count is waiting plus unread, where the desktop supports it.
- The tray tooltip gains the unread count.
- The overlay's pixels are drawn in the shell (`apps/desktop/electron/attention.ts`), with colours copied from the theme
  tokens and a test that keeps them in step. The page never sends an image.

## Why / alternatives considered

- Page-drawn image over the bridge: rejected, it widens the page-to-shell boundary (ADR-0004) for a picture the shell can draw.
- Flashing the taskbar button: rejected, notifications already exist and flashing is intrusive.
- One number only (waiting plus unread): rejected, a question and a finished result ask for different things.
- Two overlays: Windows allows one, so waiting takes priority and the description carries the rest.
- Sources give no further reason; the choices above were made for the user and can be reversed.

## Consequences

- The Windows overlay and macOS progress rendering could not be checked headlessly; they need a look in the real app.
- When the window is hidden to the tray there is no taskbar button, so no badge; the tray tooltip still shows the counts.
- A new page on an old shell (before relaunch) skips the call; the tooltip and marks stay stale until the shell restarts.
- Opening a session clears its unread count at once: the badge follows the same "seen" state as the rail.
