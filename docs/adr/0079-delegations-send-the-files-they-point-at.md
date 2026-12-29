# ADR-0079: A delegation sends the files it points at, and only those

- **Status:** Accepted
- **Date:** 2026-12-29
- **Sources:** the user's question ("When delegating, you use references to attachments, are those made visible to the subsessions? They should"); ADR-0019 (verbatim hand-off); `apps/engine/src/sessions.ts` (`#forwardAttachments`)

## Context

A user attachment is numbered inside one session. An agent that delegates (`start_session`, `message_session`, `task`) wrote
`⟦att:2⟧` in its text, but only the text travelled: the receiver had no attachment #2, so the reference read as
"BROKEN: this session has no attachment #2" and the file never reached the receiving agent or its transcript.

## Decision

When the text of a `start_session`, `message_session` or `task` contains `⟦att:N⟧`, the engine resolves N in the session
that wrote it and sends that file along as the receiver's own attachment. It shows in the receiver's transcript with its
chip, is given to the model as an image or as file text, and goes through the same queue as the message, so a message
held for a running Copilot or PI session carries its files until the turn that reads it.

- Only referenced files go. An attachment the text does not name is never sent, and the user's message is never pasted
  (ADR-0019 still holds: the agent writes the hand-off).
- Only what the sending session holds and the store still has. The same file named twice goes once.
- Only to a session of the same workspace (the same scope, or a repo of the same multi-repo workspace). No file crosses to
  another workspace, and no provider or store gains access it did not have.
- At most eight files per message.
- The receiver numbers the files itself. If its number is taken by a different file, the next free number is used and only
  the matching references in the text follow; the rest of the text is untouched.
- A reference that cannot go (no such number, file gone, other workspace, over the cap) is replaced in the text by
  `[attachment #N was not sent: <reason>]`, never left as a number the receiver could read as its own, and the sender's
  tool result lists what went and what did not.
- A hand-off with no attachment reference is unchanged, byte for byte.

## Why / alternatives considered

- Leaving the reference as text was the bug.
- Sending every attachment of the sender would hand over files nobody chose, and would repeat the rejected paste of the
  conversation.
- Forwarding by file id, or to another workspace, would need a trust rule the app does not have. It stays out until the
  user decides one.

## Consequences

- A delegation that names files costs the receiver the tokens of those files, so the cap exists.
- Tool screenshots and files the sender made itself have no number the user gave, so they are not forwardable this way.
