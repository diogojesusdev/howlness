# Archived session menu behind the next workspace row

## Goal
Clicking the ••• on a session under a workspace's **Archived** list opens the menu (`Restore`, `Delete…`) behind the
workspace row that follows it. The menu must paint above the next workspace row, like the menu of a live session row.

## Why it happens
`.hz-sess.hz-sess-archived-row { opacity: .8 }` (`ScopeRail.svelte`) makes the row a stacking context, so the menu's
`z-index: 30` (`workspace.css` `.ws-menu`) cannot escape it. The next `.hz-scope-row` is positioned and paints later
in tree order, on top of the menu. Cards already fix this with `.ws-card.menu-open { z-index: 40 }`; rows have no
equivalent.

## Steps
1. Mark the session row that has its menu open (`class:menu-open` in the `sessionRow` snippet), the same way
   `sessionCard` already does.
2. Raise it: `.hz-sess.menu-open { z-index: 40; opacity: 1 }` (after the archived-row rule, so the open row is not
   dimmed under its own menu).

## Done
In the running app the Archived session's menu (Delete…) paints over the workspace row below it; the archived card
variant still does; no console errors; `npm run check` passes.

## Not in scope
The scope's own ••• menu (its row has no opacity, so the menu already escapes), and the card variant (already fixed).
