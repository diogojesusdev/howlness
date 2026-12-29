# ADR-0091: Every quote goes to one strip above the composer, each with its own optional note

- **Status:** Accepted
- **Date:** 2026-12-29
- **Sources:** the user's brainstorm on quotes with attached notes (Workspace Master session, 2026-12-29, "Let's pick
  up the brainstorm for quotes with attached user notes … and agree on the UX before delegating it") and the choices
  agreed there: captureFlow=both, composerLayout=unified_strip, sendWithoutMainText=true, surfaces=all_surfaces;
  `docs/UX.md` (Quotes); `packages/protocol/src/refs.ts` (`MessageQuote`)

## Context

Quoting already worked from the chat, the file viewer, artifacts and My Notes, but a quote was only a piece of text:
a chip above the composer or, from the chat, an inline `[quote N]` token in the prompt. To say something about one
quote the user had to write "about the second one…" in the message, and with several quotes the agent had to guess
which remark went with which excerpt. The user asked for notes attached directly to each quote.

## Decision

- A sent quote is `string | MessageQuote` (`{ text, note?, author?, source? }`). Old sessions keep their plain string
  quotes and their `[quote N]` / `⟦quote:…⟧` tokens; both still render and still resolve for the agent.
- Every surface that can quote (chat, file viewer, artifacts, My Notes) offers **Quote** and **Add note** on a
  selection. Add note opens a small panel by the selection: Enter adds the quote and its note to the composer without
  moving the view, Shift+Enter is a new line, Esc cancels. The chat keeps **Quote in new side chat**.
- All quotes of a draft, from any surface, with or without a note, sit in **one ordered strip above the composer**.
  Each row has the source icon, a one-line excerpt that jumps to the source, the note (edited in place) or a quiet
  "Add note…", and a remove button. Selecting text no longer inserts an inline token into the prompt. A passage of
  My notes carries the source `my-notes`: its row has the notes' pen icon, clicking it opens My notes, and the agent
  reads it as being from the user's own notes.
- A message can be sent with quotes only, no other text.
- The user's bubble shows the quotes as stacked blocks (muted excerpt that jumps to its source, the note under it),
  then the message text. The agent reads numbered pairs, "Quote N" followed by "The user's note on quote N", so a
  note cannot drift to another quote.

## Why / alternatives considered

The user chose each point in the brainstorm. The rejected options there were: capturing a note only in the composer
(or only in the popover), keeping chat quotes as inline tokens beside a separate strip for the other surfaces, and
requiring main text before sending. Inline tokens were dropped for new quotes because a note has nowhere to live in
the middle of the prompt text, and two places for quotes made the order of quotes and notes unclear.

## Consequences

- A quote can no longer be placed at a chosen spot inside the prompt text; its position is its place in the strip.
- The strip holds at most 10 quotes per message (`MAX_QUOTES` in the desktop store, `MESSAGE_QUOTES_LIMIT` in the
  engine); a note is cut at 4000 characters (`QUOTE_NOTE_LIMIT`).
- Anything that sends or forwards quotes (side chats, canvas bridge, headless desktop API) passes `SentQuote`, not
  `string`. Reading a request accepts both shapes.
- Returning to inline quote tokens, or to separate strips per surface, needs the user's decision.
