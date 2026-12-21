# ADR-0014: 1.0 covers every Workspace-tab capability except Jira and Figma, PR Reviews included

- **Status:** Accepted
- **Date:** 2026-12-08
- **Sources:** `docs/PLAN.md` §1 D7 and the non-goals under it; `docs/PLAN.md` §13 O2, O3 (2026-12-08); `docs/PLAN.md` §13 H1 (Figma non-goal)

## Context

howlness v1 ported the Workspace-tab capabilities of the earlier the legacy tool harness, feature by feature (`PLAN.md` §11
parity checklist, `GAP-ANALYSIS.md`). Scope had to be fixed so milestones could close: which capabilities are in
1.0, which are permanently out, and which platforms ship first.

## Decision

- **Feature scope: every Workspace-tab capability except Jira and Figma, with PR Reviews included** (D7; O3 keeps PR
  Reviews in 1.0, milestone M5).
- **Non-goals for 1.0:** Jira, Figma, PBI workflows, multi-user/remote access, cloud sync and Linux/macOS installers
  (the code stays portable; packaging comes later — O2 is Windows-first).
- **Copilot login is delegated to the Copilot CLI itself**; howlness never stores the Copilot token.
- Consistent with Figma being out: tool images are only bytes already in the result, links are never fetched, so the
  old Figma asset download is not ported (H1).

## Why / alternatives considered

The decisions table records the scope closure (D7, O3, the non-goals) without a separate rationale for excluding
Jira and Figma; what is recorded is that they were out of the 1.0 Workspace-tab parity target while PR Reviews stayed
in. Platform scope follows the same pattern: Windows first because that is the user's platform, portable code kept.

## Consequences

- Reviving the Workspace-tab Jira or Figma integrations, PBI workflows, remote access or cloud sync is a new decision
  that supersedes this ADR, not a routine feature.
- PR Reviews being in scope is what put review sessions, PR comments, PR chips and the review presets in the engine;
  their read-only scope was later removed ([ADR-0007](0007-no-read-only-review-scope.md)).
- Jira issue references/chips and MCP Jira presets are outside this scope statement's exclusion (they are prompt
  references and MCP servers, not the Workspace-tab Jira integration); nothing here forbids them.
