# ADR-0042: Run the browser smoke set on macOS on every push, reporting only

- **Status:** Accepted
- **Date:** 2026-12-22
- **Sources:** user's answer in the macOS session (2026-12-22); `.github/workflows/cross-platform.yml`; ADR-0039

## Context

On macOS, CI only type-checked and ran unit tests, so nothing showed that the app starts and its main flows work.

## Decision

The smoke set of ADR-0039 also runs on a macOS runner on every push to `main` and on pull requests, in the
`cross-platform` workflow. A failure there does not stop a release.

## Why / alternatives considered

The user chose reporting only over blocking releases, which would also hold back Windows users for a Mac failure,
and over not running it at all.

## Consequences

A red macOS smoke job needs a look, but `publish` never waits for it. It does not cover the desktop window.
