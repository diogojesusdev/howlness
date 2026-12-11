# Keep session drafts

## Goal
Keep unsent message text, attachments, and answers to agent questions with their session when navigating away and back.

## Steps
1. Trace session and question composer lifecycles and identify existing draft state.
2. Preserve unsent state per session and question, including uploads and successful submission cleanup.
3. Add focused regression coverage and check the desktop experience.

## Done
Switching tabs or sessions restores the right unsent draft without leaking it to another session or restoring submitted content.
