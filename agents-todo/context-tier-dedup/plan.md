# One entry per context ceiling in the context picker

## Goal

The session context picker lists the same ceiling more than once for large windows, which reads like a
wrong number. For a model with a 1,048,576-token window (`deepseek/deepseek-v4.1-flash-1017`) it shows
"Model maximum · 1M tokens", "1000k tokens" and "1049k tokens" — three rows for one limit.

Reported as "DeepSeek doesn't even have 1M context". Checked, and 1M is real: DeepSeek's Models & Pricing
page documents `DeepSeek-V4.1-Flash-1017` as CONTEXT LENGTH 1M / MAX OUTPUT 384K, and OpenRouter's live
catalog serves it as `context_length: 1048576`, `max_completion_tokens` 384000 — exactly what the picker
and `models-cache.json` hold. So the bug is the tier list, not the model data.

Cause: `apps/desktop/src/lib/components/Pickers.svelte` builds the tiers as a fixed ladder plus
`model.contextWindow`, keeps everything `<= max`, and appends the max a second time. On a 1M window
`1_000_000` also rounds to the same "1M" label as the max, so the row is indistinguishable from it.

## Steps

1. Move the tier computation out of the component into `apps/desktop/src/lib/format.ts` as
   `contextTiers(contextWindow)`, so it can be unit tested.
2. Keep only tiers strictly below the maximum, and drop any tier whose `fmtContext` label equals the
   maximum's, so no row can be mistaken for "Model maximum".
3. Label the rows with `fmtContext` (so a 1,000,000 tier on a 2M model reads "1M", not "1000k"), and use
   the same formatter for the picker button's current value.
4. Unit test the helper: 1M window, 2M window, 131k window, 512k window, no window.
5. Check the pickers in the running app (`ui_*`), for a 1M model: exactly one row per ceiling, and the
   effort list for `deepseek/deepseek-v4.1-flash-1017` is off/low/high/max (its top tier is `max`; PI's
   `thinkingLevelMap` marks `xhigh` as null and OpenRouter advertises `["max","high","low","none"]`).

## Done

`contextTiers` is tested, the context menu for a 1,048,576 model shows 32k…512k and one "Model maximum"
row, `npm run check` and the desktop unit tests pass, and the change is landed on `main`.
