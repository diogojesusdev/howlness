# npm-distribution

Goal: `npx howlness` installs and starts the app, and installed copies keep themselves up to date.
Design and reasons: `docs/DISTRIBUTION.md`; work breakdown: `docs/DISTRIBUTION-PLAN.md` (read both).

## Steps (one commit each)

1. **WP1 npm layout in the shell**: pure layout decision in `electron/logic.ts` (installer / npm / dev, `HOWLNESS_LAYOUT`
   override), `--check-boot` flag, unit tests.
2. **WP2 payload**: `scripts/package-npm.mjs` (`--version`, `--out`, `--smoke`), shared build code in `scripts/lib/`,
   unit test on the output file list and dependency list, `npm run package:npm`.
3. **WP3 launcher**: `packages/launcher` (published as `howlness`), zero dependencies: install, start, update, rollback,
   status, uninstall, Start-menu shortcut. Tests against a local fake registry.
4. **WP4 update UX**: shell reads launcher `state.json`, bridge exposes update status, small banner
   ("Update ready", Restart & apply / Later), background update check every 6 h while running.
5. **WP5/6 CI and docs**: drop the `ready` guard in `release.yml` once the script is on `main`, add launcher tests to
   `test:unit`, update README, AGENTS.md and DISTRIBUTION.md.

## Done means

- `node scripts/package-npm.mjs --version 0.1.1 --out dist/npm` then `--smoke dist/npm` succeeds on Windows.
- Launcher tests pass (fresh install, no-op update, update, offline, boot-check failure keeps old version, rollback
  after 2 failed starts, held-back version, uninstall).
- Landed on `main`.

## Needs the owner (not done by the agent)

- Repository secret `NPM_TOKEN` and the `npm-publish` environment; first real `npm publish` of the launcher (`howlness`).
- A manual run on a clean Windows profile against a real registry (Electron download, Defender/SmartScreen).
