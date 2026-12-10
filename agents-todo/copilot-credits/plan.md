# copilot-credits

## Goal
Copilot AI credits shown in howlness must match what MAI Workstation (`pr-notifier/src/copilot/sessionMetrics.js`,
`sessionCredits.js`, `credits.js`) reports for the same session.

## Findings
- howlness read only the last `session.usage_checkpoint` of events.jsonl (rounded to 2 decimals). The CLI writes
  checkpoints sparsely (2 per 24 model calls in a real log) so the figure lagged, and it was null (`— credits`)
  until the first checkpoint landed. It was refreshed only when a usage event arrived, never when a session was
  opened or listed.
- MAI sums `session.usage_record` `copilotUsage.totalNanoAiu` (every model call, sub-agents included) and takes
  `max(sum, last checkpoint)`; falls back to `session.shutdown`. 1 credit = 1e9 nano AIU.

## Steps
1. `apps/engine/src/copilot/credits.ts`: pure `creditsOfLines` + cached `readSessionCredits` (mtime/size). Unit tests
   with realistic samples, including the old lagging-checkpoint case.
2. `sessions.ts`: use it; refresh credits on chat open, on usage and when building change cost.
3. OpenSpec change views: total + per-session breakdown (`cost.ts` -> protocol -> `ChangeProgress*`).
4. `ScopeRail.svelte`: hover tooltip with session credits.
5. `npm run verify`, check UI, archive folder, land.

## Done
Verify passes, numbers match MAI for real sessions in `~/.copilot/session-state`, landed on `main`.
