# fix-session-clip-right

## Goal
The Sessions transcript clips on its right edge (text runs under the turn rail and past the pane), even with the
Artifacts sidebar closed.

## Steps
1. Reproduce in the dev server and find the ancestor whose width exceeds the pane.
2. Constrain it (grid columns / min-width: 0) so the transcript wraps inside the pane.
3. Check wide content (long lines, tables, code) still wraps or scrolls inside the transcript.

## Done
Transcript text wraps within the pane at narrow widths, with and without the Artifacts sidebar; unit and
svelte-check pass; checked in the browser.
