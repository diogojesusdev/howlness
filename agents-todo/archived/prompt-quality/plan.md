# prompt-quality

## Goal
Sessions feel less intelligent in howlness than in Claude Code: they assume instead of checking, answer tersely,
and misread intent. Cause: the prompt is thin, says "be concise" three times, carries ~500 words of rich-block
syntax, and on the Copilot backend only the first user message gets any guidance (lost on compaction).

## Steps
1. One module (`apps/engine/src/prompts.ts`) owns every harness instruction. Both backends build from it.
2. Add "working principles" (investigate before asserting, read the user literally, state and check assumptions,
   verify, concise only in the final report). Rewrite the built-in presets to rely on them; drop duplicate "be concise".
3. PI/OpenRouter: feed the same instructions through `appendSystemPrompt`.
4. Copilot: send the same instructions as one tagged `<harness_instructions>` block on the first prompt, and again
   after a compaction. Never repeat it otherwise.
5. Per-turn context header (branch, dirty files, worktree) added to the prompt on both backends.
6. `HOWLNESS_DEBUG` dumps the instructions sent, so prompts can be compared with Claude Code.

## Done
- `npm run verify` passes; unit tests cover the module, the header and the Copilot re-send.
- Not verified here: how Copilot CLI's own system prompt interacts with the block (needs a real Copilot session).
