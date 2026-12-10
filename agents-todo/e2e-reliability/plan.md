# e2e-reliability: plan

## Goal

`npm run test:e2e` passes on its first attempt, every time, and does not waste minutes on retries that cannot pass.
Continues the e2e work of the Copilot orchestrator session (`e2e-readonly-checklist`), which fixed the one
deterministic failure and left the flaky ones out of scope.

## Known causes

1. **EPERM on atomic writes (all suites, and real users).** `writeJson` (`apps/engine/src/store.ts`), `notes.ts`
   and `memory.ts` write a temp file and rename it over the target. On Windows the rename fails with `EPERM`
   while another process (OneDrive sync, antivirus, a reader) briefly holds the target. The repo lives under
   OneDrive, so test data does too. Seen in unit, integration and e2e runs.
2. **Retry state leak (`e2e/openspec.spec.ts`).** A Playwright retry reuses the same engine and the same
   `openspec-stages-store` folder; `seedStagesStore()` returns early, and the Review session attempt 1 started
   is still `working`, so `Next` is disabled and the retry cannot pass.
3. **Desktop launch race (`e2e/desktop.spec.ts`).** `launch()` waits for "one window", which is also true before
   the main window exists, then gives the main page 30 s. The shell may hide it for up to 20 s
   (`SPLASH_MAX_WAIT_MS`) plus the engine boot, so a cold start runs out of time.

## Steps

1. Commit this plan.
2. Retry the rename on `EPERM`/`EACCES`/`EBUSY` with a short bounded backoff, in one helper used by `store.ts`,
   `notes.ts` and `memory.ts`. Unit-test the helper. Make the temp name unique within a millisecond.
3. Give each attempt of the stages test its own store folder and scope name.
4. Make `launch()` wait once, up to 90 s, for "only one window left and it is the app page".
5. Run the full e2e suite, measure, fix whatever else fails on a first attempt.

## Done when

- Two full `npm run test:e2e` runs pass with no test needing its retry.
- `npm run verify` passes.
- Nothing is relaxed to pass: no deleted assertions, no `retries: 0`, no longer blanket timeouts.

## Out of scope

- Moving the repo out of OneDrive.
- The `source-control` integration `ECONNRESET` seen once by the Copilot session, unless it reproduces here.
