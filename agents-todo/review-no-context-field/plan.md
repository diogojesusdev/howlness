# review-no-context-field

Goal: remove the "Context size (tokens)" input from the AI code review dialog; reviews on OpenRouter always use the model's full context.

- Delete the field, `reviewLimit` state and its use in `startConfiguredReview` (ReviewsPage.svelte).
- Drop `contextLimit` from `ReviewConfiguration` (protocol), its validation and pass-through in `apps/engine/src/reviews.ts`.
- Reword the sentence under the fields. Keep the Copilot context tier select and the composer's context picker.

Done: tests updated, dialog checked in the running app, landed.
