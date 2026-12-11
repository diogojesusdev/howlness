# ui-kit

## Goal
Stop the UI drifting into near-duplicate components. One small internal kit under `apps/desktop/src/lib/ui/`
(Button, IconButton, CollapseToggle, Card, Select) that agents must use instead of hand-rolling markup.

## Steps
1. Kit primitives + icons for panel collapse/expand.
2. Migrate every panel/sidebar collapse control (Workspaces rail, OpenSpec progress, session Artifacts, Reviews list) to `CollapseToggle`.
3. Convert utility actions (Explorer, VS Code, GitHub, copy, ...) to icon-only `IconButton` with a tooltip.
4. Document the kit (`apps/desktop/src/lib/ui/README.md`), add a "UI kit" section to AGENTS.md, add a unit test that flags raw hand-rolled controls.
5. Check in the running app, land.

## Done when
Kit exists and is documented, collapse controls look/behave identically, utility actions are icon+tooltip, guard test passes, verify green, landed.
