# ADR-0065: "Review all with AI" reviews every open PR of a Jira item against its acceptance criteria and shows what it cost

- **Status:** Accepted (cost display superseded by ADR-0099)
- **Date:** 2026-12-28
- **Sources:** user decisions relayed by the Workspace Master session (2026-12-28; design artifact `art_1614c13c386f`);
  `apps/engine/src/review-groups.ts`, `review-cost.ts`, `review-criteria.ts`, `reviews.ts`; ADR-0022, ADR-0027,
  ADR-0007, ADR-0060; `docs/UX.md` (PR reviews)

## Context

The PR reviews tab groups reviews under a Jira band (ADR-0022), but each PR was reviewed alone: no one looked at the
PRs of one Jira item together, and nothing checked them against the item's acceptance criteria (ACs). A review also
showed no cost, although it can start several sessions (reviewers, a judge, sub-agents, side chats).

## Decision

- **A review group.** The Jira band has a "Review all with AI" button. It takes the open PRs in the band (closed and
  merged ones are not counted). A review whose PR head has not moved since its last finished run is **reused**; the
  others are reviewed, **at most 3 at once** (`GROUP_CONCURRENCY`). Then **one synthesis session** compares the PRs,
  writes cross-PR findings (each on its primary PR) and gives one verdict for the item. Standard depth is the default.
- **Acceptance criteria are required input.** The engine reads the Jira item's description and ACs (read-only) and gives
  them to the synthesis session as a checklist: for each criterion it says which PRs cover it (covered, partly, not
  covered, cannot tell) with evidence, and the verdict depends on that coverage (a criterion that is not covered forces
  "Request changes"). The same ACs go to every per-PR review run inside the group, and to a single-PR review whenever
  the PR carries a Jira key.
- **If Jira cannot be read** (not configured, no access, key not found) nothing starts silently without it. The group
  (or the single review, with HTTP 424 and code `criteria-missing`) stops with a plain notice saying why; the user
  chooses "Try again" or "Continue without them". When they continue, the notice is kept on the group and at the top of
  the verdict. ACs are never invented.
- **Nothing is posted automatically.** Posting stays per PR (ADR-0027). The group view is an extra screen: it has no
  combined diff and no group comments.
- **The per-PR "Review with AI" button is unchanged**, in or out of a group. A group never blocks it; a run the user
  started is adopted by the group (and is not stopped when the group stops). Freshness and cost shown for the group are
  derived from the reviews, so an individual rerun updates them.
- **Cost.** Each review's cost is the sum of its sessions (found by `reviewId`, following sub-agents by `parentId` and
  side chats by `sideOf`), plus the banked cost of sessions that were deleted. The synthesis session has its own
  `groupId`. A Jira item's total is taken over distinct review ids (no double count) plus its groups. Copilot costs are
  shown as credits and other backends as dollars (both when mixed); a review with no cost yet shows a dash, not zero.
  Cost is shown in the review header, on review cards, on rail rows and on the Jira band heading.

## Why / alternatives considered

The user wanted the PBI judged as a whole against its ACs and wanted to see the price. Alternatives: one session reviewing
every PR (too large a context, and no per-PR findings); reviewing without the ACs when Jira is unreachable (rejected by
the user: a review that looks complete but skipped the checklist is misleading); posting the PBI verdict automatically
(rejected: posting stays a user act).

## Consequences

- **ADR-0022 is narrowed, not superseded.** Its bullet "No Jira issue data is read or written" no longer holds for
  reviews: the engine reads an item's description and ACs, read-only, with the user's Jira token (the same `JiraRefs`
  that already serves `/api/refs/jira`). Nothing is written to Jira and the grouping by key is unchanged.
- A single-PR review of a PR with a Jira key now needs "Review anyway" when Jira is not configured or cannot be reached.
- Group state is kept in `reviews/groups.json` and the cost bank in `reviews/cost.json`, beside the reviews.
- A deleted review's banked cost is dropped with it; deleting a group removes its own cost from the Jira total.
