# Stop the test lists drifting

## Goal

A test file added to the repo runs in `npm run verify` without anyone remembering to list it.

## Why

`scripts/chat-suite.mjs` writes the vitest config that `verify` and `land` actually run, and it names every test file by hand.
`apps/engine/vitest.config.ts` and `vitest.integration.config.ts` hold second, different copies of those lists, used only by
`npm run test:unit -w @howlness/engine` and friends. The copies disagree, and files fall through:

- engine unit, never run by `verify`: `bulk-import.test.ts`, `configure.test.ts` (the Configure tab), `coordination.test.ts`,
  `migration-harness.test.ts`, `provider-errors.test.ts`
- UI unit, never run by `verify`: `keyShape.test.ts`, `orchestration.test.ts`, `configure/collect.test.ts`
- `vitest.integration.config.ts` names files that do not exist and omits most that do.

A test that is not listed passes by not running, which is worse than no test.

## Steps

1. Run each unlisted file once and record what fails. Fix real failures, or say why a file stays out.
2. In `chat-suite.mjs`, replace the hand-written lists with globs: engine unit = `test/**/*.test.ts` minus `*.integration.test.ts`;
   integration = `test/**/*.integration.test.ts` minus the two browser suites (`ui-browser`, `ui-agent`, which launch Chrome);
   UI unit = `src/**/*.test.ts` + `electron/*.test.ts`. Keep the Copilot-home sandbox `setupFiles`.
3. Make `apps/engine/vitest.config.ts`, `vitest.integration.config.ts` and `apps/desktop/vitest.config.ts` use the same globs, so the
   per-package scripts agree with `verify`.
4. A guard test is not needed: with globs there is nothing to forget. Do say in the config comment why the browser suites are excluded.

## Done when

- `npm run verify` runs every non-browser test file in the repo, and passes.
- The three vitest configs and `chat-suite.mjs` agree, with the exclusions written down once.
- Anything a newly included file turned up is fixed or recorded here.

## Outcome

- The lists are globs now, in `chat-suite.mjs` and the three vitest configs. `verify` went from 49 to 54 engine unit files (546 → 586 tests)
  and from 14 to 17 UI files (104 → 116 tests); the ten unlisted files all passed. The integration set is unchanged: the same ten files.
- The browser suites (`ui-browser`, `ui-agent`) stay out of the gate on purpose, and the reason is written next to the glob.
