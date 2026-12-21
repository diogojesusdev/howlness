# ADR-0027: A PR review is one screen: findings in the diff, its chat beside it, comments saved to GitHub as you go

- **Status:** Accepted
- **Date:** 2026-12-21
- **Sources:** the user's answers while designing the PR Reviews overhaul (2026-12-21); builds on ADR-0014 and ADR-0022

## Context

The first PR Reviews tab spread one review over cards, a setup dialog and three tabs (Comments, Submit, History).
Findings were read away from the code, talking to the AI about one meant leaving for the Workspace tab, and comments
reached GitHub's pending review only through a "Save draft to GitHub" button.

## Decision

- **One screen.** The whole diff is one scroll; findings, threads and drafts sit under their lines. A panel beside it
  has Findings, Comments and Chat.
- **The discussion opens beside the diff**, and it is the same session the Workspaces rail lists under that pull
  request. While it is open there it is the app's open session; leaving PR Reviews puts back the workspace, session and
  draft the user had.
- **Comments save as you go.** Every added, edited or removed comment is synced in the background to the user's own
  pending review on GitHub, which only they can see. Submitting (or "Post now" on one comment) is the only thing that
  publishes. The summary is sent with the submit: GitHub refuses to add one to a pending review that has none.
- **A dismissed finding is remembered** with the review, and later AI reviews are told not to repeat it.

## Why / alternatives considered

The user chose the panel over jumping to the Workspace tab, and saving as they go over keeping comments local until
submit. An embedded copy of the chat was not built: one open session means one chat, with every feature of it.

## Consequences

- Only one session is open at a time in the app, so the panel's chat and the workspace's cannot show two at once.
- A comment written in howlness shows in the user's pending review on GitHub right away, and a pending review started on
  GitHub has to be finished there first.
- Making comments local-only again, or moving the discussion out of the review, needs a new ADR.
