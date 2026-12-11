# ui-kit-adopt

## Goal
Make the UI kit (`apps/desktop/src/lib/ui`) the only way to build buttons, icon buttons, cards and selects, so the UI is uniform.

## Steps
1. Let `Button` / `IconButton` pass through extra attributes (aria-*, data-*, style, id).
2. Codemod every raw `ws-btn-*` text button, `ws-btn-icon` / `.icon-btn` button and `ws-group` / `hl-empty-card` div to the kit.
3. Hand-migrate what the codemod cannot (class: directives, native selects).
4. Tighten `uiKit.test.ts` to forbid raw equivalents (empty legacy list where possible).
5. Check svelte-check, unit tests, look at the running app, land.

## Done when
No raw hand-rolled equivalents remain outside `lib/ui` (or each is listed with a reason), checks green, landed.
