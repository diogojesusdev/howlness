# Fix the Copilot context meter

## Problem

On a Copilot-backend session the metrics line showed `ctx 100% 1.9M/872K` while the real context was ~73K.
The Copilot CLI's `session/prompt` result reports `usage` summed over every model call of the turn (37 calls in
the observed turn: 1,882,686 input tokens, biggest single call 72,912). `SessionHost.#copilotUsage` stored that
sum as `contextTokens`, overwriting the accurate figure from ACP `usage_update {used,size}`; the desktop store
did the same from the `usage` event. Per-turn totals are right for the in/out/cache counters, wrong for context.

The CLI does auto-compact (a 128K-window session on the same machine shows 15 `session.compaction_complete`),
but howlness drops `compaction_update` / `compaction_summary_chunk`, so Copilot sessions never show a
compaction marker or count `metrics.compactions`.

## Steps

1. `packages/protocol`: add a `context` event `{ used, size }`.
2. Engine: `#copilotUsage` no longer writes `contextTokens`; the `context` handler publishes the new event.
3. Engine: map ACP `compaction_update` to the existing `compaction` event (start/end) and count it.
4. Desktop store: `usage` events stop setting `contextTokens`; a `context` event sets `contextTokens`/`contextWindow`.
   OpenRouter/PI sessions keep deriving context from their usage (a PI usage event is per call, so it is correct).
5. Tests: unit test for the update mapping; integration test that the fake ACP's `usage_update` survives the
   turn-end usage total.

## Done

- After a long tool-looping turn, `contextTokens` equals the last `usage_update.used`, not the turn total.
- The meter updates live while the turn runs.
- A Copilot compaction shows the compaction marker and increments `compactions`.
- `npm run verify` passes; checked in the desktop window (Electron) with the mock/fake backend.
