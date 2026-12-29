# ADR-0093: Chat status cards preserve the change report read for the reply

- **Status:** Accepted
- **Date:** 2026-12-29
- **Sources:** Issue #1, feature 3. ADR-0060 (Specs lane), ADR-0090 (code checks).

## Context

A live read on every mount changed the meaning of old status replies. An empty list of failures also looked healthy when GitHub had supplied no checks.

## Decision

Store the dated single-change report read by openspec_status on the assistant timeline item when the turn answers with a howl-status card. One card selects one change. The agent writes only the short Done, Waiting for you and Next interpretation. The app supplies all facts. Latest requests a separate report and keeps the original interpretation labelled. Snapshot switches back without a request.

Show Specs first, once, including before its PR exists. Compare verify.md's canonical decision with the code dates from Git and local edits. Newer code makes the decision stale. Missing evidence is unavailable. Show partial coverage explicitly and never turn missing checks into a pass.

## Consequences

A timed-out GitHub read preserves the available OpenSpec facts and discloses the gap. Old replies and replies without a single-change status call have Latest only and disclose the missing snapshot. Timelines grow by one structured report per change shown. Reading history with snapshots needs no GitHub connection.
