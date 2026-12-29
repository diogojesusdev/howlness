# ADR-0037: OpenSpec Overview is the change graph alone; its Summary is deprecated

- **Status:** Accepted (superseded in part by ADR-0077)
- **Date:** 2026-12-22
- **Sources:** the user's request of 2026-12-22: "on openspec workspaces, make the openspec overview summary tab hidden completely. we are deprecating it in favor of the graph!"; supersedes ADR-0032.

## Context

ADR-0032 gave OpenSpec Overview two views, Summary and Graph, and opened on Summary. Both drew the same change, so every
change to a step's words or actions had to be made twice.

## Decision

- OpenSpec Overview shows the change graph and nothing else: no Summary, no switch between views.
- A view remembered from before (`overview` in the side panel's saved state) is ignored.
- `ChangeProgressColumn.svelte` and `ChangeProgress.svelte`, which drew the Summary, stay in the repo unused and marked
  deprecated.

## Why / alternatives considered

The user chose the graph over keeping both. The sources record no other alternative.

## Consequences

- New work on the Overview goes into the graph (`ChangeGraphColumn.svelte`) only.
- The one control only the Summary had, Start all for the services of a local environment, is not on screen any more:
  each service starts from its repo's lane. Bringing it back means giving it a place in the graph.
- Bringing the Summary back, or deleting its files, is the user's decision.
