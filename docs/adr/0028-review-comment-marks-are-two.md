# ADR-0028: A review comment is marked addressed or not addressed, nothing in between

- **Status:** Accepted (superseded in part by ADR-0104: an addressed comment is no longer open)
- **Date:** 2026-12-21
- **Sources:** the user's question about the comment menu and their choice "Cut to two" (2026-12-21); `docs/PLAN.md`
  R5 (the addressed checks, which had four values)

## Context

The check that reads whether the author dealt with a comment answered addressed, partly addressed, not addressed or
unclear, and the comment's menu offered each of them as a mark to set by hand. The user asked why one comment needed so
many states. The marks are labels: nothing else acts on them.

## Decision

- A mark is **Addressed** or **Not addressed**, or there is none. The menu and the AI check use the same two.
- The check calls a partial fix, or one it cannot verify, not addressed, and its evidence says which. The evidence is
  the mark's tooltip.
- Marks saved as partly addressed or unclear read as not addressed.

## Why / alternatives considered

The user chose two over keeping all four.

## Consequences

Adding a third mark needs the user's decision. A nuance about a fix goes in the evidence, not in a new state.
