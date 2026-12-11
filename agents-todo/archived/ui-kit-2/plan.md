# ui-kit-2

## Goal
Extend the UI kit with the next most-duplicated controls: Menu/MenuItem, Tabs, Chip, Card header icon, Button as link, and move SecretsButton onto Button, then forbid the raw forms in the guard test.

## Steps
1. Survey raw usages (menu items, tab families, chips/tags/counts).
2. Card `icon` header, Button `href`, SecretsButton on Button; empty the guard allow-list.
3. Chip and MenuItem primitives, migrate.
4. Tabs primitive covering ws-tab / subtab / hl-tab / os-tab, migrate.
5. Guard test + README, check, unit, land.

## Done when
No raw equivalents outside lib/ui, checks green, landed. Picker rows and text inputs are left for later (composer pickers are another session's).
