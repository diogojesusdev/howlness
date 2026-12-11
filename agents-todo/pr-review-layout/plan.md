# PR review layout: more room for the diff

## Goal
The code diff on the PR Reviews page gets most of the width. The GitHub, Findings, Drafts and History panels
take about 42% of the width today, which makes the diff narrow and its lines wrap.

## Steps
1. Move the panel tabs into a narrow icon strip on the right edge. Clicking a tab opens a resizable drawer;
   clicking the open tab again closes it, so the diff can use the full width. Remember width and open state.
2. Let the reviews list on the left be hidden and shown again.
3. Make the header compact: PR details (people, checks, description) collapse into one line.
4. Diff: one toolbar row (file picker, previous/next file, actions), line numbers, no wrapping (horizontal scroll).
5. Keep accessible names used by e2e (tabs, regions, "Changed file" combobox); update e2e where the layout changed.

## Done when
- Browser and Electron screenshots show the diff using most of the width, drawer open and closed.
- `svelte-check`, desktop unit tests and the reviews e2e pass.
