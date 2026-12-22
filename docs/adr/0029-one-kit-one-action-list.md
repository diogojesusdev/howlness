# ADR-0029: Every control comes from the kit, every action from one list, and tests refuse the rest

- **Status:** Accepted
- **Date:** 2026-12-22
- **Sources:** the user's request of 2026-12-21 (a UI audit showing "now" against "proposed") and their answer to it on the same day: "fix and apply ALL suggestions in your report without breaking features and without making the design worse, while also ensuring that in the future agents are more likely to not break these rules".

## Context

The audit found the same job drawn several ways: four designs for on and off, seven for Save, five ways to ask before
deleting (27 calls of the browser's own pop-up), twelve kinds of tabs, and icons that changed meaning between screens. The kit
existed, but nothing stopped a screen from drawing its own.

## Decision

- Dialogs, questions, switches, segmented choices, search boxes, waiting and empty states come from `lib/ui`. A new control goes
  there first, with its README entry and its place on the gallery page (`/kit.html` of a dev server, `src/kit/Gallery.svelte`).
- `lib/actions.ts` holds each action once: icon, words, and whether it destroys something. Buttons say `action="delete"`.
- What can be undone happens at once and offers Undo. What cannot is asked with `confirmAction`, never `window.confirm`.
- `uiKit.test.ts`, `actions.test.ts`, `gallery.test.ts` and `nativeTitle.test.ts` fail on a hand-made copy.

## Why / alternatives considered

Rules in a document were already there and drifted, because several agents build screens at the same time. A failing test
reaches every one of them. Rejected: a lint rule set (the repository has no linter) and visual snapshots (they fail on any change
and say nothing about which rule was broken).

## Consequences

An exception needs an entry with its reason in the test, so it is seen in review. Adding a kind of button costs one row in
`actions.ts`.
