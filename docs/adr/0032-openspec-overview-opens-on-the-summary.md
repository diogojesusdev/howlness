# ADR-0032: OpenSpec Overview opens on a summary; the change graph is one click away

- **Status:** Superseded by ADR-0037
- **Date:** 2026-12-22
- **Sources:** the user's request of 2026-12-21 (a UI audit showing "now" against "proposed") and their answer to it on the same day: "fix and apply ALL suggestions in your report without breaking features and without making the design worse, while also ensuring that in the future agents are more likely to not break these rules".

## Context

The Overview opened on the change graph: every step of every repo, two environments, deploy modes and drag gestures, before
anything was deployed. The older OpenSpec progress column had been hidden when the graph replaced it.

## Decision

- OpenSpec Overview has two views, Summary and Graph. Summary (steps, tasks, the next step, checks, repos) is what a workspace opens on.
- The graph keeps everything it had. The view the user picks is remembered per workspace.

## Why / alternatives considered

The next step is the most frequent question; the graph answers "how do these repos fit together". The audit asked the user
because it changes rules they had written for this panel; they accepted.

## Consequences

Both views stay in use, so a change to a step's words or actions is made for both. The graph's rules in `docs/UX.md` still hold,
for the graph.
