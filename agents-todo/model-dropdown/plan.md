# model-dropdown

Goal: model names in the shared `Select` popup are fully readable and context sizes read correctly.

- Popup: min-width = trigger, grows to content up to a max, clamped to the viewport; names wrap to two lines instead of truncating; hint (context size) is its own right-aligned column; full name in a tooltip.
- Context sizes: the raw numbers (OpenRouter `context_length`, e.g. 1,048,576) are right; the formatting (`Math.round(n/1000)` -> "1049k") is not. One shared `fmtContext` in `format.ts` (k below 1M, M with at most one decimal) used by Select hints, Settings, Reviews and the composer picker.
- Unit tests for `fmtContext`.

Done: verify green, checked in the running app at normal and narrow width, landed on main.
