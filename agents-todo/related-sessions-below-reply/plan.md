# related-sessions-below-reply

## Goal
A reply's related sessions are reachable from the reply itself, at every view density.

Reported from the running app (quiet density): the orchestrator answered "Waiting on that session", the only
session card was a hidden `links` row ("quiet · 1 hidden"), so nothing on screen linked to it.

## What is wrong today (investigated first)
- `links` timeline items (`link_sessions`) are quiet-only-hidden: `isQuiet` drops them, so the one card under a
  reply disappears in quiet density.
- The card is drawn *before* the turn's final reply, where the agent happens to call `link_sessions`. The user
  expects it under the answer.
- `buildRelated` suppresses ids already in a `links` item, so the final reply never shows them itself.
- `mentionedIds` only matches `howlness://session/<id>`, while the prompt and `parseInternalHref` use
  `howlness:session/<id>` — mentions written the documented way are never found.

## Steps
1. `related.ts`: a `links` item's ids feed the turn's related card (relation `linked`), instead of being excluded;
   `mentionedIds` accepts both `howlness:session/<id>` and `howlness://session/<id>`.
2. `related.ts`: `linksUnderReply` — a `links` item a later assistant reply covers is not drawn as its own row;
   one with no reply after it (turn still running, cancelled) still is.
3. `RelatedSessions`/`ChatView`: the card renders under the final reply in quiet/normal/detailed; the quiet help
   no longer promises to hide related sessions.
4. Update `docs/NEXT-ACTIONS.md`, unit tests (`related.test.ts`), then check the real orchestrator session in the
   running app at quiet and normal density.

## Done when
The reported session shows its "Remove agents-todo convention" card under the final reply in quiet and normal
density, unit tests are green, and the change has landed on `main`.
