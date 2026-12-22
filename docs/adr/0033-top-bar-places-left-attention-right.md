# ADR-0033: The top bar has places on the left and attention on the right; rare things wait in the ? menu

- **Status:** Superseded by ADR-0035
- **Date:** 2026-12-22
- **Sources:** the user's request of 2026-12-21 (a UI audit showing "now" against "proposed") and their answer to it on the same day: "fix and apply ALL suggestions in your report without breaking features and without making the design worse, while also ensuring that in the future agents are more likely to not break these rules"; commit `cc5973e7`; ADR-0016.

## Context

The top bar gave the same weight to pages, status, feedback and settings. Workspace views were icons whose names only showed on
hover, and what waited for the user was spread over the sidebar, tabs and badges.

## Decision

- Left: the name with the backend under it (the user's request, commit `cc5973e7`), then Workspace and PR reviews. Right: problems,
  Search (Ctrl K), Needs you, help, Settings.
- "Needs you" lists every permission request, question, failure and finished review of every workspace.
- The ? menu holds the shortcuts, the introductions, the release notes with the version, and Provide feedback.
- Workspace views show their names. Five are always there, the rest wait under More, and the open one always shows.

## Why / alternatives considered

This replaces where ADR-0016 put the version and the `Release notes` text (under the name in the top bar); the rest of ADR-0016
stands. The audit asked the user before moving release notes and feedback; they accepted.

## Consequences

A new page is a place on the left or a command in Ctrl K, not another button on the right. A new shortcut is added to
`lib/shortcuts.ts`, so the sheet lists it.
