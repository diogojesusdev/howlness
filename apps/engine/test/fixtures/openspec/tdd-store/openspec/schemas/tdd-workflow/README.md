# tdd-workflow

A repo-agnostic OpenSpec schema for **test-first, evidence-driven** changes.
It works for a single code repo (default) or multiple repos via optional
`ROUTING.md`/`REPOS.md` files.

## Flow

```text
clarify (mandatory) -> proposal -> specs -> design -> review (independent gate)
  -> test-plan (scenario -> test map) -> tasks (red/green/refactor)
  -> apply (one repo at a time) -> verify
```

OpenSpec's `requires:` only guarantees an artifact **file exists**; the review
verdict and TDD ordering are agent-honored instructions. The CI gate
(`.github/workflows/openspec-review-gate.yml`) mechanically checks the canonical
review fields for PRs that check off tasks.

## Artifacts

| Artifact | File | Purpose | Requires |
| --- | --- | --- | --- |
| clarify | `clarify.md` | Questions, scope, target repos, branch, design links | — |
| proposal | `proposal.md` | Why, capabilities, affected repos, impact | clarify |
| specs | `specs/**/*.md` | Behavioral requirements and testable scenarios | proposal |
| design | `design.md` | Architecture, interfaces, testability, security, rollback | proposal, specs |
| review | `review.md` | Independent adversarial review; gates test-plan | proposal, design, specs |
| test-plan | `test-plan.md` | Scenario-to-test ledger, all affected repos | proposal, review |
| tasks | `tasks.md` | Red-green-refactor checklist | test-plan |
| apply | code in each repo | TDD implementation, one repo at a time | tasks |
| verify | `verify.md` | Evidence and canonical decision | tasks |

## Canonical fields

- `review.md`: `VERDICT: APPROVE | APPROVE_WITH_CHANGES | REVISE`
- `review.md`: `CHANGES_APPLIED: yes | no | n/a`
- `verify.md`: `DECISION: PASS | PASS_WITH_WARNINGS | FAIL`

Allowlist success: proceed only on `APPROVE` (or `APPROVE_WITH_CHANGES` with
`CHANGES_APPLIED: yes`) and a non-failing decision. A missing file or unfilled
placeholder is blocking.

## Usage

```powershell
# from the store root
openspec new change <change-id>
# one artifact at a time:
tdd-continue
```

`<change-id>` is kebab-case. If the request includes an issue key or URL, use a
lowercased, kebab-safe form; otherwise use a name the user provided. The schema
records the target repo(s) and branch in `clarify.md`.

Single repo: no `ROUTING.md`/`REPOS.md` needed. Multi-repo: fill both; `apply`
resolves `../<repo-name>` by default and honors a gitignored `REPOS.local.md`
override.

## What is intentionally generic

- No tracker is required. Issue keys are optional; GitHub/Jira/other links are
  recorded as source references.
- No branch pattern is mandatory. The target repo's convention wins; fallback is
  `feat/<change-id>` or `fix/<change-id>`.
- No design tool is mandatory. Figma/design links are optional; specific node
  ids are recorded when present.
- No test framework is mandatory. `REPOS.md` records each repo's test surface;
  non-executable repos use real mechanical checks.
- No second model/CLI is mandatory. The reviewer prefers a different model when
  approved, otherwise a fresh-context subagent; it never self-reviews.

## Adapting it

- Put product/repo facts in `ARCHITECTURE.md`, `ROUTING.md`, `REPOS.md`.
- Keep project-specific rules in `openspec/config.yaml`; do not fork the schema
  for one product unless the workflow itself changes.
- The schema is self-contained: copy `openspec/schemas/tdd-workflow/` and the
  supporting `grill-me` skill into another store. There is no central sync
  dependency.
