# Verification

## Task completion

- [ ] Every checkbox in tasks.md is checked, or the reason is recorded
- Open items: <!-- none, or task id + reason -->

## Per-repo evidence

<!-- A checked box without evidence is a blocking finding. -->

- **<repo>**
  - Branch:
  - Files changed:
  - Test/check command + result:
  - `git status` / `git diff --stat`:
  - Commit/PR policy followed:

## Instruction reconciliation

<!-- Update only existing convention/instruction files that gained durable
     guidance. Do not create instruction files for ticket-specific behavior. -->

- **<repo>**: <!-- files updated + reason, or "N/A - no reusable guidance changed" -->

## Review integrity

- [ ] `review.md` has `VERDICT: APPROVE`, or `APPROVE_WITH_CHANGES` with
      `CHANGES_APPLIED: yes`
- [ ] The verdict is not stale (proposal/design/specs unchanged since review)
- [ ] Every finding is fixed or rebutted; Critical/Moderate rebuttals accepted

## Deviations

<!-- Differences from the planned repo order or scope; "none" if exact. -->

## Decision

<!-- One canonical line: -->

DECISION: <PASS | PASS_WITH_WARNINGS | FAIL>
