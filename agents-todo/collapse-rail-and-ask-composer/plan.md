# collapse-rail-and-ask-composer

## Goal
1. The "Repos & folders" panel can be collapsed; collapsed, it is a narrow strip with the tab name written vertically. Remembered across restarts.
2. The free-text answer on an agent question offers the same options as the main prompt: the pickers (agent, model, effort, skills), attachments and secrets.
3. While a question waits for an answer, the main prompt box is visually disabled.

## Steps
- `WorkspacePage.svelte`: collapsed state (localStorage via `layout.ts`), `rail-collapsed` class, strip button.
- `ScopeRail.svelte`: optional `onCollapse` prop and a collapse button in the head. CSS for `.hz-strip*` already exists in `workspace.css`.
- `AskCard.svelte`: render `<Pickers compact />` in the answer form.
- `Composer.svelte`: `disabled` prop (dimmed, inert, explains why). `ChatView.svelte`: pass it while an unanswered question exists.

## Done
- Collapse/expand works and is remembered; the strip shows the name vertically.
- The answer box has pickers, attachments, secrets; the main composer is dimmed and inert during a question and returns after the answer.
- `npm run check` passes; looked at in the running app.
