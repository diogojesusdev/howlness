# ADR-0116: Agents publish reports as HTML by default

- **Status:** Accepted
- **Date:** 2026-12-30
- **Sources:** the user's request in the session that built it (2026-12-30)

## Context

Artifacts were markdown unless the agent chose otherwise. HTML artifacts already ran in a sandbox with the
`window.howlness` bridge.

## Decision

Reports, analyses, reviews and before/after comparisons are published as self-contained HTML. Plans, specs and short
notes the user edits stay markdown, as does anything the user asks for in markdown. HTML artifacts show screenshot and
artifact pictures (ADR-0115), which the engine puts in the page when serving it, and a selection in them offers Quote
(ADR-0091). This is guidance to agents; a publish with no file name is still markdown.

## Why / alternatives considered

The user's reason: HTML is more dynamic and gives agents more control and interactivity. File paths are not put into
HTML pages, unlike markdown, because the page's scripts could read them.

## Consequences

Reports cost more output tokens and are edited as source, not as formatted text. Mermaid is not drawn in them.
