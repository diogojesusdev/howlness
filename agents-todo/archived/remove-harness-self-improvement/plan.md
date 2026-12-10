# Remove the harness self-improvement feature

## Goal

howlness ships a feature that lets the app change itself: the checkout the engine runs from is pinned as a
special **Harness** scope, a session there gets `harness_status` / `harness_apply` tools, a banner offers
*Restart & apply* / *Relaunch & apply*, and the engine/shell can restart itself (exit code 75, `app.relaunch()`,
auto-restart) to run the new code.

Remove it completely. howlness stays a desktop harness for coding agents; it just stops being able to modify and
restart itself. Changing howlness becomes an ordinary development task: edit, `npm run verify`, `npm run app`.

## What goes

- `apps/engine/src/harness.ts` (whole module) and `apps/engine/test/harness.test.ts`.
- Every `Scope.self` special case: the pinned self scope, `ensureSelf`, `#pinFirst`, self refusals in
  `rename` / `remove` / `worktree`, the self-first sort. The scope is not recreated on boot.
- The `harness` preset, `settings.harness` (`autoApply`), `harness_status` / `harness_apply` tools, `HarnessBridge`,
  `/api/harness*` routes, `AppState.harness`, the `harness.status` / `harness.restart` events.
- The "harness area" bookkeeping for the checkout: `HOWLNESS_SHELL_STARTED_AT`, `HOWLNESS_PROBE`,
  `HOWLNESS_SUPERVISED`, `HOWLNESS_SOURCE_ROOT`, `RESTART_EXIT_CODE` (75) handling in `scripts/dev.mjs`.
- The shell restart path: `relaunch()` in Electron, `restartEngine` / `relaunchApp` on the desktop bridge, the tray
  item that restarted the harness to apply a change.
- The UI: the Harness banner, the Harness tab/preset default, the harness labels on the rail, and the store section
  that drove them.
- Docs that describe the capability.

## What stays

- Ordinary scopes and sessions. Any repo a user adds, including a howlness checkout added as a normal scope — it is
  just a scope, with no pinning, no tools, no restart.
- Restarting the app when it misbehaves (relaunch from the tray), because that is recovery, not self-improvement. It
  no longer carries any "apply the change" meaning.
- `e2e/harness.spec.ts`: despite the name it tests general harness parity (images, next steps, session links, source
  control, drag) and never the self-improvement flow. Keep the coverage; rename the file only if it reads as
  misleading.

## Steps

1. `packages/protocol`: drop `Scope.self`, the `Harness*` types, the harness events, `AppState.harness`,
   `Settings.harness`, and the restart/relaunch bridge methods. Keep the OpenSpec `self` (store-itself) concept.
2. Engine: delete `harness.ts`, unwire it from `main.ts` / `sessions.ts` / `pi/tools.ts` / `policy.ts` /
   `paths.ts` / `emoji.ts` / `config.ts`, and strip the `self` handling from `scopes.ts`.
3. Migration: drop a persisted `scope.self` row and a `defaultPresetId: 'harness'` / `settings.harness` on load, so
   an existing install does not boot into a scope the app no longer knows.
4. Desktop: remove `HarnessBanner` / `HarnessPage`, the store harness section, the "Harness" tab and preset default,
   and the `scope.self` branches in the rail/page. Pick a neutral name for the first tab.
5. Electron: remove the harness envs, the bridge methods and the tray item that existed to apply a change; keep a
   plain relaunch when the app misbehaves.
6. Tests + docs: delete the harness unit tests and their vitest entry, fix tests that assert harness env or presets,
   update `README.md`, `AGENTS.md` and `docs/PLAN.md` where they describe the capability.
7. `npm run verify`, plus a look at the desktop window for the tab/rail change.

## Done means

- `rg -i "harness_(status|apply)|scope\.self|RESTART_EXIT_CODE|relaunchApp|restartEngine"` finds nothing that still
  implements the feature.
- `npm run verify` passes.
- A fresh data folder boots with no self scope; a data folder from before the change boots too, with the stale scope
  and preset dropped instead of erroring.
- The desktop window shows no Harness banner, no Harness tab, and no way to restart the app to apply a change.
- Landed on `main` through `node scripts/worktree.mjs land remove-harness-self-improvement`.

## Notes

- Two unrelated `self` concepts must survive: OpenSpec's "the store itself" (`repos.ts`, `env-routes.ts`,
  `digest.ts`, `runner.ts`, protocol lines about OpenSpec repositories). Only the harness scope is removed.
