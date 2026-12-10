# calmer-thinking

## Goal
The agent's reasoning is a wall of text while it streams (open by default). Make it easy to keep up with:
one quiet line by default that names what the agent is thinking about now, full text only on demand.

## Steps
- New `Thinking.svelte`: closed `<details>`; summary = "thinking" + the latest bold heading in the text
  (or the first words when there is none) + number of steps; a spinner while streaming. Opened, the text is
  capped in height and scrolls, in a smaller dimmed type.
- `ChatView.svelte`: use it for finished and streaming thinking (no longer open by default).
- Unit test for the heading extraction.

## Done
- A long reasoning block takes one line until clicked; the live line follows the current heading.
- `npm run check` and unit tests pass; looked at in the running app.
