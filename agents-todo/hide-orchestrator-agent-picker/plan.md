# Hide the agent picker on orchestrator sessions

## Goal

An orchestrator session always runs the hidden `orchestrator` preset. It is implicit, so the composer's
`agent <name>` picker must not appear there. The user cannot pick or switch it, and showing "agent Orchestrator"
is noise.

## Cause

`Pickers.svelte` filters hidden presets out of the menu, but keeps the current one (`item.id === store.picks.presetId`)
and always renders the `agent` button. For a new orchestrator session `store.picks.presetId` is `'orchestrator'`
(`store.svelte.ts`, `kind === 'orchestrator'`), so the button shows it.

## Steps

1. In `apps/desktop/src/lib/components/Pickers.svelte`, render the agent picker only when the selected preset is
   not `hidden`. Ordinary sessions are unchanged.
2. Keep the logic in a small pure helper if it can be unit tested without mounting the component.
3. `npm run check` and `npm run test:unit`.
4. Look at a new orchestrator session and an ordinary session in the running app.

## Done

- New orchestrator session and an open orchestrator session show model / effort / mode / skills, no agent button.
- Ordinary sessions still show the agent picker.
- Checks pass.
