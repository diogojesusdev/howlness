# message-actions

## Goal
1. A cancelled prompt shows once: the user message in the history carries the strikethrough, `cancelled` label and
   the Edit-and-resend / Delete controls; the separate duplicate card goes away.
2. Every message (user and agent) has a hover "Quote in prompt" button that appends the whole message to the composer
   draft as a Markdown blockquote and focuses the composer.
3. The TODOs card label "done when" becomes "DoD".

## Steps
- `lib/messageActions.ts`: pure helpers (`foldCancelled`, `quoteBlock`, `appendQuote`) + unit tests.
- ChatView: fold cancelled items into their prompt; add the quote button to user and assistant messages.
- PlanPanel: rename the label.

## Done
Verified in the running app, `land` green.
