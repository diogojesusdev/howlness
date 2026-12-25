# ADR-0044: Follow remote main from headless installations

- **Status:** Accepted
- **Date:** 2026-12-25
- **Sources:** Request to synchronize headless installations across development PCs (2026-12-25); [ADR-0043](0043-shared-headless-engine.md); [ADR-0001](0001-landing-local-push-is-release.md)

## Context

The Pi originally ran an image assembled from one PC's checkout. Development now happens across PCs and the headless installation should follow the canonical GitHub branch.

## Decision

On a headless host, a systemd user timer checks remote `main` every 15 minutes. The updater builds an image from the fetched Git revision, checks the candidate's API and replaces the live container when its sessions are idle. Keep the previous container until the new one starts successfully. The data volume, provider environment file and Tailscale proxy live outside the Git checkout.

## Consequences

The running image records its source revision. A push from any development machine can reach the headless host through the scheduled update. An active session or a failing image delays the switch. The desktop release process continues under ADR-0001.
