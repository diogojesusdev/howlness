# Detail steps: quiet / normal / verbose

## Goal

The chat footer shows the detail level as one small cycling button reading `quiet · 9 hidden`. Replace it with a
three-step segmented control — `quiet | normal | verbose` — so the current step is visible and any step is one
click away instead of a cycle.

## Steps

1. Rename the third step `detailed` to `verbose` in `ChatView.svelte` (the help text, the streaming-answer check and
   the quiet/fold predicates), migrating a stored `howlness.density = 'detailed'` to `verbose` and keeping the old
   `howlness.verbose` on/off key mapping.
2. Drop `cycleDensity` for a `setDensity(level)` that resets the fold overrides, and render the three steps as the
   existing `.ws-seg` control (`role="group"`, `aria-pressed` on the active step) with the per-step tooltip.
3. Keep the held-back row count, but only in the active step's tooltip: the footer shows three words, not a count.
4. Restyle the control for the metrics strip (right aligned, mono, lower case, no count text).

## Done means

- The footer reads `quiet | normal | verbose`, the current step pressed, right aligned after the metrics.
- Clicking a step sets that level: quiet folds everything and hides noise, normal folds older turns, verbose shows
  and expands everything.
- Each step has a tooltip; the current one also says how many rows the view is holding back.
- A browser that still has `howlness.density = 'detailed'` opens on `verbose`.
- No console errors; `npm run test:unit` and desktop `svelte-check` pass for the worktree.
