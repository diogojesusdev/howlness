# ADR-0036: Feedback has its own button in the top bar; other rare things wait in the ? menu

- **Status:** Accepted
- **Date:** 2026-12-22
- **Sources:** the user's request of 2026-12-22; the user's follow-up the same day ("Show it to everyone"); ADR-0035, which this supersedes.

## Context

ADR-0033 put Provide feedback in the ? menu with the other rare things. The app is at an early stage of development and
the user wants people to see that they can send feedback.

## Decision

- Left: the name with the backend under it, then Workspace and PR reviews. Right: problems, Search (Ctrl K), Needs you,
  Settings, Provide feedback, help.
- "Needs you" lists every permission request, question, failure and finished review of every workspace.
- Provide feedback is a button with its name, not a menu item. Everyone sees it. Without `gh`, the draft opens on GitHub's new-issue page in the web browser.
- The ? menu holds the shortcuts, the introductions and the release notes with the version.
- Workspace views show their names. Five are always there, the rest wait under More, and the open one always shows.

## Why / alternatives considered

The user: it is important that users see it at such an early stage of development.

## Consequences

A new page is still a place on the left or a command in Ctrl K. Feedback is the one rare action with its own button;
moving it back into the menu needs a new decision.
