# ADR-0012: npm launcher and payload, self-update with rollback, a Copilot-only edition

- **Status:** Accepted
- **Date:** 2026-12-09 (updated 2026-12-12 for the Copilot-only edition and trusted publishing)
- **Sources:** [`docs/DISTRIBUTION.md`](../DISTRIBUTION.md); `docs/PLAN.md` §1 D4, D9; `docs/PLAN.md` §6; commits `c1354b9b` and `f5987e0d` (2026-12-12)

## Context

howlness ships to Windows users without code signing. Unsigned executables have no SmartScreen reputation (per file
hash, so every release starts at zero), and Windows 11 Smart App Control blocks unsigned executables without
reputation; a download-and-execute installer or `.exe` of our own would look like malware to Defender/EDR. Electron
is ~100+ MB and changes rarely; the payload changes every merge. Enterprise users with GitHub Copilot licences need a
build without PI/OpenRouter (`COPILOT-BACKEND.md`).

## Decision

- **Two npm packages, no executable of our own.** `howlness` (launcher: tiny, zero dependencies, `bin` entry) and
  `howlness-app` (payload: bundled engine, built SPA, Electron main/preload, production deps; only built output is
  published). Everything published is JavaScript; the only binaries are Node (signed by the OpenJS Foundation, the
  user's own) and Electron fetched by npm tooling.
- **On-disk layout** `%LOCALAPPDATA%\howlness\` (launcher copy, `app\<version>\`, `runtime\electron-<v>\` shared
  across versions, `state.json`, `logs\`); user data stays in `%APPDATA%\com.howlness.app`, untouched by updates.
- **Self-update:** every start checks the registry at most every ~6 h (silent failure offline); a newer version
  installs in the background, is boot-checked in a throwaway data dir, then applies on next start or from the update
  banner ("Restart & apply", naming the sessions it would interrupt; never restart under a running session). A newly
  activated version that fails to boot twice rolls back to `previous` and is held back until a newer one appears; the
  last 2 versions are kept. Single instance via the Electron lock.
- **No malware-shaped patterns:** no `postinstall` scripts in the payload (CI fails the build if one appears; the
  smoke test allows only reviewed `REVIEWED_INSTALL_SCRIPTS`), no `irm | iex`/`curl | sh`, no registry/`PATH`/
  scheduled-task writes, nothing outside the user profile.
- **Publishing:** `.github/workflows/release.yml` publishes on a push to `main` whose `npm run verify` is green, only
  when the repository variable `NPM_PUBLISH` is `true`, with npm trusted publishing (OIDC, no stored token). Version =
  `major.minor` of the root `package.json` + workflow run number as patch (bump `minor` by hand for a larger
  release). The launcher is published by the same job when `packages/launcher/package.json`'s version is not on npm
  yet; a payload needing a newer launcher sets `minLauncher`. Playwright e2e runs separately, informational.
- **Editions:** `npx howlness --copilot-only` installs `howlness-app-copilot` (same version and build, without the PI
  packages; the engine forces the Copilot CLI backend and never starts PI); `--full` switches back; the choice is
  `edition` in `state.json`. `howlness.edition: "copilot"` in the payload tells the engine (`HOWLNESS_EDITION`).

## Why / alternatives considered

Unsigned `.exe`/installers have no reputation and Smart App Control blocks them (DISTRIBUTION.md "Why this shape").
A second editions package rather than an install flag: npm cannot skip a regular dependency by a flag, optional
dependencies install silently missing on failure, and a separate package keeps its own `npm-shrinkwrap.json`
(`--ignore-scripts` also skips Electron's own postinstall, so the launcher runs Electron's `install.js` itself once
per version). Trusted publishing instead of a stored token: a stolen CI run cannot leak a long-lived token.

## Consequences

- **A push to `main` is a release** ([ADR-0001](0001-landing-local-push-is-release.md)); every green merge publishes a
  new version and users pick it up within hours.
- The PI SDK must stay lazily imported so the Copilot-only edition boots ([ADR-0005](0005-pi-pinned-and-isolated.md)).
- Nothing publishes until `NPM_PUBLISH` is `true` and the npm trusted publisher (and the `npm-publish` environment)
  are configured; the packages are private-repo public tarballs, so nothing you would not publish goes in.
- Not yet published to npm / not verified on a clean Windows profile against the real registry (as documented in
  DISTRIBUTION.md); macOS/Linux packaging is out of scope for 1.0.
