# ADR-0104: An addressed review comment is no longer open

- **Status:** Accepted
- **Date:** 2026-12-30
- **Sources:** the user's request for TASK-mark-comments-addressed-in-triage (2026-12-30); ADR-0028

## Context

ADR-0028 gave a review comment two marks, Addressed and Not addressed, and said "The marks are labels: nothing else
acts on them." The triage modal for an OpenSpec workspace's PR comments offers comments to an agent, and the graph
reports how many comments are open. The user asked to mark comments addressed in the triage modal and for addressed
comments to stop counting as open in the graph.

## Decision

- The Addressed mark removes a comment from the open set: open-comment counts and flags in the report, graph, status
  and source-control list exclude it, and the triage picker offers it no longer as open.
- An addressed comment is still a handled comment, and stays visible and unmarkable in its own Addressed group (in the
  triage picker it is shown but cannot be picked for triage). Not addressed and no mark stay open.
- The mark can be set and cleared by the user from the PR comment lists, and the Addressed check sets the same mark.
  Marks share the existing review store, including for a PR without a stored review yet.
- This supersedes ADR-0028's statement that the marks are labels nothing else acts on; the two-mark vocabulary
  remains.

## Why / alternatives considered

The user's request is the decision. A separate open/closed flag was rejected because it would duplicate the Addressed
mark and break the two-mark vocabulary from ADR-0028.

## Consequences

Every place that counts or filters open review comments uses the shared addressed rule rather than only checking
whether a comment was handled. The agent's Addressed check and a manual mark have the same effect on open counts, and
clearing the mark makes the comment open again. Adding another mark, or letting Not addressed suppress open counts,
still needs the user's decision.
