# ADR-0110: Chat follow stops only on a click in the session or a significant upward scroll

- **Status:** Accepted
- **Date:** 2026-12-30
- **Sources:** the user's request in conversation (2026-12-30): "Sometimes im on a session and the scroll goes crazy, teleporting me mid conversation instead of just following the session log. Also, let's only stop folowing the session log if the user either clicks on stuff from the session or scrolls a significant amount up"; `apps/desktop/src/lib/chatScroll.ts`; `docs/UX.md` §6

## Context

While a turn streams, the chat thread follows the agent's output by pinning itself to the end. The old rule stopped
following as soon as the view moved up by 1 px (`followAfterScroll`), on any upward wheel event (even one that did
not scroll), and on a scrollbar press. It also read any layout-induced upward clamp of `scrollTop` (a chapter
folding, a tool step closing, a prompt row being replaced) as the reader leaving the end. When the end kept moving
under a streaming reply, that could leave the reader parked in the middle of the conversation, and a trackpad nudge
or one wheel tick could silently stop following.

## Decision

While following, only the reader's own action can stop it:

- A press in the session history (`isHistoryPress`: text, a fold head, the scrollbar) stops following at once.
- A scroll gesture driven by the reader (wheel, keys, touch, scrollbar drag) stops following only once its cumulative
  upward travel reaches `FOLLOW_STOP_PX` (96 px, about five lines of chat text). Smaller upward moves, including a
  trackpad nudge or a single arrow key, keep following: the pin waits for the gesture to end, then settles back at
  the end. Upward travel is cancelled by downward travel within the same gesture.
- Layout changes, our own pins and programmatic jumps never change the follow flag, however far they drag
  `scrollTop`. They cannot turn following off, and they cannot turn it on for a reader who had left.
- Following turns back on only when the reader scrolls or drags the scrollbar to the bottom, clicks "Latest" /
  "Follow the agent", or sends a prompt.
- The "Latest" control is hidden while the view is following: a small scroll up settles back on its own, so the
  button would flash for a move that is not leaving the log.

## Why / alternatives considered

The user asked for exactly this split: clicks stop following, and small upward scrolls must not. The threshold sits
above a nudge and a one-line key (and the 24 px `JUMP_SLACK`) and below a PageUp or a few lines of deliberate
scrolling; 96 px is also reached by one 100 px mouse-wheel notch. The alternative of using the distance from the end
was rejected because streaming grows that distance by itself with no reader input. Letting a small upward scroll
hold until the next output was rejected: when the turn has stopped it would leave a following view parked a few
lines up with no rule for when it returns, while settling back at the end keeps "following" true at the bottom.

## Consequences

The follow rule needs to know whether a scroll event came from the reader's gesture; `ChatView` marks the gesture on
wheel, touch, scroll keys and scrollbar drag, and passes it to `followAfterScroll`. Other auto-scrolling surfaces
(`CommandOutput`, `SubagentThread`) keep their own simpler rule; changing them needs its own decision. The
threshold lives in `chatScroll.ts` and its tests, and `docs/UX.md` §6 states the user-visible rule.
