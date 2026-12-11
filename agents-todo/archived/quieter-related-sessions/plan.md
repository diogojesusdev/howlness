# Quieter related-session cards

Goal: the "Related sessions" card under a reply should show only what the user needs to recognise and
judge the session at a glance — its state, relation, progress, last activity and result. Drop the
implementation detail: the backend (`openrouter` / `copilot`), the model, and the git branch.

## Steps

1. `RelatedInfo` (`apps/desktop/src/lib/related.ts`): remove `engine` (backend · model) and stop falling
   back to the branch in `where`. `where` keeps the OpenSpec change and stage only, because that is what
   names the work rather than which branch it happens to be on.
2. `RelatedSessions.svelte`: stop rendering the engine line; keep the change/stage with an icon that is not
   the branch arrow.
3. Update `related.test.ts` for the new shape.
4. Check it in the running app (unit checks + `ui_*` look at a rendered card).

## Done when

- No card shows a model, a backend or a branch name.
- State, relation, change/stage (when the session is on an OpenSpec change), progress, time and result still show.
- `npm run test:unit` and `npm run check` pass; the card was looked at in the app.
