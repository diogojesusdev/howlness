# OpenSpec side bar: Checks above Code, and never hidden by the chat

## Goal

Two changes to the Change progress column of an OpenSpec folder's Sessions tab:

1. The **Checks** row sits above the **Code** row, so what the checks say is read before the code's environments.
2. The column never draws under the chat and never clips its own content: at any window width it fits inside its
   own box, and when the window is too narrow for both a readable column and a chat, the layout adapts.

## Why

- A screenshot of a real session shows the Code row's service lines (`Unlink` / `Link`, Start / Stop, the state text)
  running past the column's right border and under the chat pane: the buttons are not allowed to shrink or wrap, and
  the column keeps a fixed pixel width however narrow the window gets.
- The Checks row is the fastest answer to "can I move on?", and it sits below a Code row that can be tall.

## Steps

1. Move `<ChecksStrip>` above the Code `section` in `ChangeProgressColumn.svelte`; keep the `!detail.archived`
   guard on Code and the a11y labels (`Checks of the code`, `Code and environments`) unchanged.
2. Make the column's contents fit its width:
   - a `min-width: 0` chain from the column down to each row, so nothing forces a min-content width larger than the
     box;
   - the environment lines and the PR line wrap instead of pushing their buttons past the border;
   - the row label column narrows with the column instead of holding a fixed 52px.
3. Make the column bounded by the window: its remembered width is clamped to the space actually available, so the
   chat keeps a readable minimum and the column never overlaps it. The remembered width comes back when the window
   is wide again.
4. Below the app's existing 1100px breakpoint the column stacks above the chat instead of squeezing it, so the
   sidebar stays readable in a narrow window.

## Done when

- The Checks row is above the Code row in an OpenSpec folder's Sessions tab.
- At 1440, 1100 and 1000 px wide windows the column's own box contains its content (no horizontal overflow inside
  the column, nothing drawn over the chat pane), and the page has no horizontal scrollbar.
- Resizing the column with the handle still works and is remembered; the layout at a wide window is unchanged.
- `npm run check` passes, and the OpenSpec e2e specs that read the Checks and Code rows still pass.
