---
name: howlness-ui
description: "Design and build a howlness UI change so it fits the rest of the app: read the UX rules, look at the screen first, write the interaction down, then screenshot and critique the result before reporting. Use for any change under apps/desktop/src that adds, moves or restyles something a user sees or clicks."
---

# Build a UI change that fits

`docs/UX.md` holds the rules; `apps/desktop/src/lib/ui/README.md` holds the controls. This skill is the order of work.
Do not skip to editing: most UI rework in this repo came from code written before anyone looked at the screen.

## 1. Before you write code

1. **Read `docs/UX.md`** and the UI kit README. Both are short.
2. **Look at the screen you are changing.** Start your worktree's dev server (`npm run dev:fake` with the worktree's
   ports), open it (`ui_open`, or the browser tool you have) and take a screenshot of the area, plus its neighbours.
3. **Open `http://127.0.0.1:<ui port>/kit.html`**: every control in every state. Pick from there; do not draw a control that is on it.
4. **Find the pattern to copy.** Name the existing screen or component that already does the closest thing (the
   reference table at the end of `UX.md` is a start). Read its markup and CSS; reuse its structure and kit controls.
5. **Write the interaction in 3–5 lines** in your notes before coding:
   - what the user sees at rest, and what appears on hover or focus;
   - what they click, how big the target is, and what happens (same frame);
   - where it sits, and which existing element it lines up with;
   - what happens in a narrow pane;
   - which pattern it copies.
   If you cannot write these lines, ask the user instead of guessing. For a new screen or a large redesign, show the
   user these lines (and a screenshot of where it goes) before building.

## 2. While you build

- Kit controls only (`Button`, `IconButton`, `Chip`, `Menu`, `Popover`, `Tab`, `Select`, `Input`, `Card`, …).
- `action="…"` from `lib/actions.ts` on buttons and menu rows, not an icon you picked. A new kind of action gets a row there first.
- `Dialog` / `confirmAction`, `Switch`, `Segmented`, `SearchField`, `Loading`, `EmptyState`, `MenuButton`: never a copy of them.
- Theme tokens from `lib/theme/tokens.css` only; no raw colours, `--type-*` sizes, no capitals, `--mono` only for code.
- Match the file's spacing and sizes to its neighbours instead of inventing new ones.
- Remove what your change makes redundant (a duplicated count, an old button) in the same change.

## 3. Look at the result and critique it

1. Screenshot the changed area **in context** (not just the element) at the default width, and again at a narrow
   width (`ui_open` with `width: 900` or less, or a narrow side panel). Exercise hover, the click, and the empty and
   long-text cases (a long name, zero items, many items).
2. Go through this checklist against the screenshots and fix every "no" before reporting:
   - [ ] Does it look like the screen next to it (row height, alignment, icon size, fonts, colours)?
   - [ ] Is it quiet at rest: no new boxes, fills, outlines or chips unless they mark attention?
   - [ ] Is it on one line where it can be, with long text cut, not wrapped?
   - [ ] Is the control beside the thing it acts on, and is the whole row or title the click target?
   - [ ] Does the narrow width still work: nothing clipped, overlapped or wrapped into chrome?
   - [ ] Does anything repeat what is already on screen?
   - [ ] Did anything move, scroll, collapse or switch without the user asking?
   - [ ] Do labels use sentence case and say what happens? Does every icon have a label?
   - [ ] Are `ui_logs` free of errors and warnings from your change?
3. If the change touches native integration (clipboard, drag-and-drop, file pickers, notifications, the shell), say
   that it needs a look in the desktop window: you must not launch it yourself (`AGENTS.md`, rule 6).

## 4. Report

Follow `AGENTS.md`'s report shape. Name the pattern you copied in the technical details. Show the final screenshots (default and
narrow) directly in the chat with `ui_screenshot`, so the user reviews a picture, not a guess. Do not publish routine
before/after or verification screenshots as session or workspace artifacts unless the user asks; artifacts are for
standalone deliverables such as mockups and reports. If the user corrects something that
`docs/UX.md` does not cover, add the rule there in the same change.

Run the guards before you commit: `npx vitest run --config vitest.config.ts src/lib/ui src/lib/theme src/lib/actions.test.ts` from
`apps/desktop`. When one fails, use the control it names; an entry in its exceptions needs a reason the user would accept.

Then continue with `howlness-verify` and `howlness-land`.
