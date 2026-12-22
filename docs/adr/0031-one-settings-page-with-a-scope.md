# ADR-0031: One Settings page; the scope at its top picks every workspace or this one

- **Status:** Accepted
- **Date:** 2026-12-22
- **Sources:** the user's request of 2026-12-21 (a UI audit showing "now" against "proposed") and their answer to it on the same day: "fix and apply ALL suggestions in your report without breaking features and without making the design worse, while also ensuring that in the future agents are more likely to not break these rules".

## Context

Skills, personas, MCP servers, CLI tools and hooks lived in Capabilities, in a workspace's settings and partly in Settings, each
with its own layout and its own copy of the lists.

## Decision

- Settings has one list of sections (`lib/settingsNav.ts`), used for every workspace and for one of them. The switch at its top
  changes the scope and keeps the section.
- There is no Capabilities page. In a workspace, rows follow "every workspace" until switched there; a changed row says "changed here"
  and can follow again.
- A row reads the same in both: name, facts, ⋯, and its switch at the right end.

## Why / alternatives considered

The two lists answered one question ("what may sessions here use?") from two places. Rejected: links between the pages, which
the app already had.

## Consequences

A new setting picks a section in `settingsNav.ts`, not a page of its own. The `howlness:settings/…` links keep working. The engine
still calls the lists capabilities (`list_capabilities`).
