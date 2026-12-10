# Picker items: name only, description on hover

## Goal
The agent and skills dropdowns in `Pickers.svelte` list long descriptions under every name, which clutters the UI.
Show only the name in each option; show the description in a tooltip on hover.

## Steps
1. In `apps/desktop/src/lib/components/Pickers.svelte`, drop the `<small>` description line from agent and skill options
   and put the origin + description in the option's `title` tooltip.
2. Keep the "Automatic" and "Manage" rows readable (their hint moves to a tooltip too).

## Done
- Agent and skill options show one line (the name). Hovering shows the description.
- `npm run check` passes; the dropdown has been looked at.
