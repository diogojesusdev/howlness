# Interactive diagrams

## Goal

A `mermaid` block in any markdown surface (chat, thinking, ask cards, artifacts, reviews, the spec
browser) renders as a diagram the user can open in a viewer and zoom, pan, fit and copy the source
from — and normal chat agents are told to draw one when a picture explains something faster than
prose.

## Why

`mermaid` blocks already render (`lib/markdown.ts` placeholder, `Markdown.svelte` lazy-loads mermaid
v12 with a dark theme), but they are static: a diagram wider than the message is scaled down to
`max-width: 100%`, so its labels become unreadable and there is no way to look closer. The built-in
summary agent is the only prompt that mentions mermaid at all, so a chat session never draws one on
its own.

## Decisions

- **Keep the `mermaid` fenced block as the format.** The alternative (a dedicated JSON graph block
  type rendered by a node/edge library) needs a new dependency, a real `npm install` worktree and a
  new format agents must learn. Diagrams agents already write keep working, and every markdown
  surface gets the feature for free.
- **`securityLevel: 'strict'` stays.** A diagram inside a message must never run JavaScript, so
  Mermaid `click` directives and `%%{init}` stay inert. "Interactive" here means zoom, pan, enlarge
  and copy — not scripted nodes.
- **One viewer, mounted by the shell.** `App.svelte` renders `DiagramViewer`; a diagram opens it
  through module state in `lib/diagramView.svelte.ts`. A message therefore carries no dialog of its
  own, and the overlay is available in every page that renders markdown.
- **Click, not a hand-rolled toolbar in the message.** The rendered figure gets `role="button"`,
  `tabindex="0"` and a hover affordance from the draw step; the real controls (zoom, fit, copy,
  close) live in the viewer and use the UI kit.

## Steps

1. `lib/markdown.ts` emits the mermaid placeholder as a figure (`div.md-mermaid > pre.hl-mermaid`).
2. `lib/diagramZoom.ts`: pure zoom/clamp/fit maths (unit tested).
3. `lib/diagramView.svelte.ts`: which diagram is open, plus the source lookup per figure.
4. `components/DiagramViewer.svelte`: full-window overlay — wheel zoom at the pointer, drag to pan,
   zoom in/out/fit buttons, copy source, Escape and click-outside to close, focus restored on close.
5. `components/Markdown.svelte`: after a successful render, decorate the figure and open the viewer
   on click or Enter/Space (delegated, so a re-render needs no listener cleanup); styles.
6. `App.svelte`: mount the viewer; `lib/icons.ts`: `zoom-in`, `zoom-out`.
7. `apps/engine/src/prompts.ts`: a `mermaid` line in the shared rich-rendering guidance (both
   backends), with the portability rules the summary prompt already states.
8. Tests: zoom maths, the prompt line; then `npm run check`, desktop unit tests, engine unit tests.
9. Look at it in the running app (`dev:fake`; the mock reply already contains a flowchart): open a
   diagram, zoom, pan, fit, copy, close, and read the console.

## Done

- Clicking a rendered diagram (or focusing it and pressing Enter) opens the viewer with that SVG.
- Wheel zooms around the pointer, dragging pans, zoom/fit buttons and the percentage follow, Escape
  and a click on the backdrop close it, and focus returns to the figure that opened it.
- Copy puts the mermaid source on the clipboard and confirms with a toast.
- A chat session's harness instructions mention fenced `mermaid` blocks.
- `npm run check` and the desktop/engine unit tests pass; the interaction is verified in the app with
  the `ui_*` tools and no console errors.
