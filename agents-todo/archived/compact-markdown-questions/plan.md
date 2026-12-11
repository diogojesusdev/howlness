# Compact Markdown questions

## Goal
Render question bodies as Markdown, keep their context intact, and give the final ask its own clear line with less wasted space.

## Steps
1. Reuse the existing Markdown renderer for the question body and final ask.
2. Separate a trailing question from a combined body without changing stored question text.
3. Tighten card, choice, input, picker, and Markdown spacing within question cards only.
4. Add focused regression coverage and inspect the rendered card in Electron.
5. Archive this plan and land through the worktree script.

## Done
Markdown formatting is visible, context precedes a distinct final ask, answer controls still work, and the compact card is landed on main.

## Implementation
Question cards render both context and the final ask with the shared Markdown renderer. A trailing prose question is separated for display only; stored question text stays unchanged. Spacing changes are scoped to question cards.

## Validation
Focused question-body tests cover combined text, standalone asks, lists, links, and code. The Electron regression checks Markdown, context order, compact spacing, narrow-card overflow, and sending an answer.
