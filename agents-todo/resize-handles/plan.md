# resize-handles

Goal: make resizable edges discoverable. Every panel divider uses `ResizeHandle.svelte`, so the change is shared.

Steps:
1. Wider invisible hit zone (about 10px each side) so near-misses grab the edge.
2. A grip that grows and brightens with the pointer distance (`--prox`, 0..1, set from a window pointermove).
3. Keep the resize cursor; no effect while pointer is far, no interference with drag, scroll or selection (grip is pointer-events none).

Done: checked in the running UI, landed on main.
