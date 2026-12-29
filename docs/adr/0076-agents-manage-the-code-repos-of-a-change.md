# ADR-0076: Agents manage the code repos of a change, and Open PR asks for its permission first

- **Status:** Accepted
- **Date:** 2026-12-29
- **Sources:** user request in conversation (2026-12-28); the OpenSpec walkthrough of 2026-12-28; ADR-0064;
  `apps/engine/src/features/openspec/auto-link.ts`, `runner.ts`, `apps/desktop/src/lib/openspec/stageStart.ts`

## Context

The stage prompts tell agents to record a change's code repos with `openspec_repos`, but Copilot sessions did not have that
tool, so the list stayed empty and the user had to fill it. Open PR found out at its last step, with everything pushed, that
the GitHub CLI is read-only by default.

## Decision

- Copilot sessions get `openspec_repos`, and it never asks. The user's own picks still stay theirs.
- **A code stage that edits a file in a repo the change does not list adds that repo** as the agent's pick.
- Starting Open PR where sessions may not change GitHub asks once, "Allow this workspace to open pull requests?", and a yes
  sets the GitHub CLI to read and write for that workspace only. A workspace that has the permission is never asked. An agent
  that starts Open PR is told to ask with `request_capability`.

## Why / alternatives considered

Making the GitHub CLI read and write by default was not chosen: the user wants the question only where the permission is missing.

## Consequences

A repo can appear in a change without anyone picking it; the user removes it in the change's Code row.
