# Skills history: last load only, header only

## Goal
1. The header's skills list shows each skill once, with the time of its last load.
2. The skills icon and popover on the session cards in the rail are removed; the header is the only place.

## Steps
1. `ChatView.svelte`: collapse loads to the latest per skill name, still newest first.
2. `ScopeRail.svelte`: remove both card buttons, the popover snippet and its state/handlers/styles.

## Done
- One row per skill, last load time. No skills icon on the session cards. `npm run check` passes.
