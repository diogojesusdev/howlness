# Questions always accept a free-text answer

Goal: the agent's question card (`AskCard.svelte`) always offers the free-text box (with attach, paste and drop,
and the secrets button), whatever `allowFreeform` says, and picking a suggested answer copies it into that box
so the user can edit it before sending.

Steps
1. Show the textarea unconditionally.
2. Clicking a choice fills the textarea with its label instead of clearing it; the text sent is the textarea content.
3. Send is enabled by text or attachments.

Done: `npm run check` and unit tests pass; the card looked at in the running UI.
