# ADR-0040: Install on a Mac with npx; ship no signed download

- **Status:** Accepted
- **Date:** 2026-12-22
- **Sources:** user's answer in the macOS session (2026-12-22); `docs/CROSS-PLATFORM.md`; ADR-0012

## Context

`npm run package` can build a `.dmg` on a Mac, but macOS only trusts one signed and notarized with a paid Apple
Developer ID. `npx howlness` downloads Electron's own signed build and needs neither.

## Decision

The Mac route is `npx howlness`. No `.dmg` is signed, notarized or published by the release; it stays a local build.

## Why / alternatives considered

The user chose npx only over wiring signing into the release with their own certificate and Apple password.

## Consequences

A `.dmg` built by hand is refused by Gatekeeper unless opened with right-click → Open. A signed Mac download needs
the user's decision, an Apple Developer account and secrets they add themselves.
