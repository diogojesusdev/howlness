# Inline composer pickers

## Goal

The agent / model / effort / context / mode / skills / permission pickers currently sit on their own row above
the prompt box. Move them into the prompt box's action row, next to the attach (paperclip) and secrets (key)
buttons, so the composer takes one line less of vertical space and the chat history gets that height back.

```
before                          after
┌ agent model effort ... ┐      ┌───────────────────────────────┐
│                         │      │ Message the agent…            │
│ Message the agent…      │      │                               │
│ [📎][🔑]          [Send]│      │ [📎][🔑][agent][model]…  [Send]│
└─────────────────────────┘      └───────────────────────────────┘
```

## Steps

1. `Composer.svelte` takes an optional `controls` snippet and renders it in `.hl-composer-actions`, left of the
   flexible spacer, so Send stays on the right. ChatView passes `<Pickers compact />` there and drops the
   `.hl-pickers-line` row.
2. Keep the pickers readable in a narrow panel without a second row: in the composer the two-line label/value
   button collapses to icon + value (label hidden) and the caret is dropped, so each picker is a compact chip.
   The picker group may shrink and scroll instead of wrapping.
3. Popovers still open upward and are fitted into the window by `fitPicker`.
4. Update the e2e coverage that asserted the old separate row and its label behaviour.

## Done means

- The composer is text + one action row; no picker row above it.
- Every picker works (choose agent, model, effort, context, mode, skills, permission) from inside the box.
- The attach and secrets buttons and Send stay where they are and remain reachable at narrow panel widths.
- `npm run check`, the desktop unit tests and the chat e2e spec pass; the result is looked at in Chrome and in the
  Electron window.
