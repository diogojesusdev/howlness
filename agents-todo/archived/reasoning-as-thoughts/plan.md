# Reasoning is a thought, not the reply

## Goal
An agent's reasoning is part of what it does, not what it says. When the provider streams reasoning (PI's `thinking`
blocks, Copilot's thought chunks), it must not be written into the assistant message, where it renders at full size as
if it were the answer. It belongs in a `thinking` timeline item: small, muted, one collapsed line
(`▸ THINKING <gist>`), inside the foldable "Worked" group — exactly what `Thinking.svelte` already renders and what
nothing writes today. That is how every reasoning line the user sees ends up quiet and collapsible instead of a wall
of body text.

## Steps
1. `apps/engine/src/timeline.ts`: `textOfContent` takes text blocks only; add `thinkingOfContent` for the thinking
   blocks.
2. `apps/engine/src/sessions.ts` (`message_end`): append a `thinking` item for the reasoning when there is any, and the
   assistant item from the answer text alone; `live.lastText` only from an answer, so the session card's last result is
   not reasoning either.
3. `apps/engine/src/sessions.ts` (Copilot events): accumulate the run's `thinking` events and append the same
   `thinking` item when the assistant message ends, so both backends share one transcript shape.
4. `apps/desktop/src/lib/store.svelte.ts` (`message.end`): mirror that item from the reasoning deltas the UI already
   holds, before the answer, so the live view matches the transcript; skip an empty answer item.
5. `apps/desktop/src/lib/components/ChatView.svelte`: reasoning is its own quiet folded line already, so keep it at
   `normal` density (only `quiet` drops it, streaming reasoning included) and say so in the density help.
6. `apps/engine/src/pi/mock.ts`: a `[think]` prompt streams reasoning before the answer, so the path is reachable
   without a real model (and in tests).
7. Tests: unit test for `textOfContent` / `thinkingOfContent`; an integration test that a `[think]` turn persists one
   thinking item with the reasoning and an assistant item with the answer only.

## Done
- A `[think]` turn in the running app shows the reasoning as collapsed muted lines inside the "Worked" group — open at
  `normal`, gone at `quiet` — and the reply bubble holds only the answer.
- Opening a reasoning line shows its text small and muted; clicking the line collapses it again.
- The reasoning is still in the transcript after a reload, and no assistant item text contains it.
- Engine typecheck, engine + desktop unit tests and `npm run check` pass; the screen is checked with the `ui_*` tools.
