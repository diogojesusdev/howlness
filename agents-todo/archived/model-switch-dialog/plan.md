# Model switch mid-turn

## Goal

Swapping the model while a turn is running currently applies the new model to the live
session immediately, silently. On a Copilot session that means the turn in flight is
answered by whichever model is picked next; on a PI session the running stream is
re-pointed mid-flight. Neither is visible to the user, and neither is necessarily what
they wanted.

Ask, once, when the swap happens mid-turn: interrupt? defer? or apply now (as today)?
Answering it must also make "apply now" an explicit choice rather than an accident.

## Steps

1. **Engine, deferring.** `SessionRecord.pendingModel` (a model reference, plus the
   context window it implies). `configure()` gains `mode: 'now' | 'defer'` for the model
   only, defaulting to `now`. `defer` records the pick without touching the live session.
   `#startRun` applies and clears it before the next prompt, so the turn the user is in
   never changes model under it.
2. **Engine, ordering fix.** `configure()` writes `record.model`/`contextWindow` before
   `setModel` can throw, so a refused model leaves the record claiming a model that was
   never applied. Validate and apply first, then write the record.
3. **Engine, interrupt.** `retry()` refuses while the session is still running, and the
   Copilot `abort()` waits up to 8 s for the wire turn to go idle. Close that gap so an
   `abort → configure → retry` sequence from the client cannot race itself into a 409.
4. **Client, the dialog.** `store.setPick('model', …)` on a running session opens the
   modal instead of posting. Cancel restores the previous pick (the picks are already
   optimistic). The three actions: interrupt (abort → configure → retry), defer
   (configure with `mode: 'defer'`), now (plain configure). Only the composer's picker
   opens it — the ask-card picker is not mid-turn in the same sense and keeps the plain
   POST.
5. **Tests.** `pendingModel` is used by the next turn and not by the one in flight; a
   refused model leaves the record as it was.

## Done means

- Picking a model while the turn runs never changes the model under the running turn
  unless the user picked "apply now".
- `npm run verify` passes from the worktree.
- Checked in the desktop window, not only the browser.

## What shipped

- The config field is `modelTiming: 'now' | 'defer'`, not `mode`, so it cannot be
  confused with the session mode the same payload carries.
- Step 3 changed shape: the Copilot `prompt()` now waits up to 30 s for a cancelled turn
  to go idle instead of throwing, which is what `abort → configure → retry` needs.
- Looking at it found a bug: "Apply now" left the dialog open, because answering it
  re-entered `setPick` without a timing flag and armed the dialog again.
- Verified in a browser against the running app with a throwaway second mock model:
  the dialog renders, all three answers close it, "defer" leaves `model` on the old model
  with `pendingModel` set and applies it before the next prompt. Deliberately not landed
  with a UI test: fake mode ships one model, so a Playwright spec for this would have no
  way to switch and would only test a harness stub.
