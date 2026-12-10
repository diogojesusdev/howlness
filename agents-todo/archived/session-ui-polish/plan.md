# Session UI polish: density, verbosity, permissions, layout, Copilot credits

## Goal

Five changes the user asked for on the AI session view, in the order they gave them:

1. **Less vertical margin between tool cards.** The chat is a stack of boxed tool cards; the gaps make a
   twelve-tool turn read as a page of separate paragraphs.
2. **A verbose toggle** that hides the low-signal parts of a turn (agent thinking, successful reads/searches,
   compaction notices, next-step chips) so a long turn can be read as what it actually changed.
3. **A permissions-mode picker** to the right of the skills picker, default **Allow all**, controlling whether a
   tool call may run, must ask, or is refused.
4. **Layout fixes.** The prompt box has far too much padding; the session pane clips its right-hand content
   (badges/chips cut off, text running under the scrollbar); the chat must never scroll horizontally.
5. **Copilot credits.** When the backend is the Copilot CLI, show the AI credits a session consumed, and an
   aggregate per OpenSpec change (the OpenSpec cost bar currently sums `costUsd`, which is always 0 for Copilot).

## Why

From the user's report and two screenshots of the running desktop app:

- Tool cards show ~10px of gap plus their own borders, which reads as mostly whitespace on a turn with many
  small calls.
- The chat view is clipped on the right in a narrow pane and has a horizontal scrollbar: a wide diff/`pre`
  block forces the thread wider than the viewport instead of scrolling inside itself.
- The prompt element above the diff is padded like a card, so it takes more height than its one line of text.
- Copilot sessions show tokens only; the user wants the number they are actually billed in.

## What "done" means

- A tool-heavy turn is visibly denser (roughly half the gap) and still readable; expanded cards keep their box.
- Verbose off by default hides thinking and successful read/search calls; a per-turn count of what is hidden
  says so, and flicking the toggle shows everything again. The choice persists across sessions and restarts.
- The permissions picker sits right of the skills picker, defaults to Allow all, and its value reaches the
  engine's approval policy per session (not just the global setting). Ask mode still surfaces approval cards;
  Read-only still refuses writes on both backends.
- Nothing in the chat view can create a page-level horizontal scrollbar at 700px width; long diff/prose lines
  scroll inside their own block. The prompt box padding is normal (comparable to the composer).
- Copilot sessions report credits per session and the OpenSpec change panel aggregates them; OpenRouter
  sessions keep the USD figure they have today (one unit per session, labelled).
- `npm run verify` passes, and the changes were looked at in the desktop window (`npm run app`) at a narrow
  pane width.

## Steps

### 0. Baseline

Read the pieces that decide the answers before changing anything: `apps/desktop/src/lib/store.svelte.ts`
(`picks`, `setPick`, `metrics`), `ChatView.svelte` (timeline filter + prompt rail + metrics line),
`Pickers.svelte`, `ToolCard.svelte`, `packages/protocol/src/index.ts` (`SessionSummary`, `SessionMetrics`,
`BackendCapabilities`, `ChangeCost`), `apps/engine/src/sessions.ts` (`#copilotUsage`, `#copilotApproval`,
capabilities), `apps/engine/src/policy.ts`, `apps/engine/src/features/openspec/cost.ts` + `runner.ts`.
Run the app once to see the real layout at the pane width in the screenshot instead of guessing which element
overflows.

### 1. Density

- `apps/desktop/src/lib/theme/overrides.css`: `.hl-thread` gap (10px) and `.hl-tool` margins are the bulk of
  the space; `.ws-messages` gap adds more between non-tool rows. Bring the thread gap down, tighten the card's
  own vertical padding, and keep the expanded body's padding so text does not touch the border.
- Check the tool-to-tool spacing that comes from `.rich` margins in the same file and from `ToolCard.svelte`'s
  own `<style>` block (if any).
- Done when a 10-call turn fits noticeably more rows in the same height without cards touching.

### 2. Verbose toggle

- Keep the timeline as the source of truth in the engine; the toggle is a **view** filter in
  `ChatView.svelte` (`visibleTimeline`). Hidden when off: `thinking` items, successful `read`/`grep`/`find`/`ls`
  tool cards, `compaction` notices, `next` step chips, `links` chips. Always shown: user and assistant
  messages, failures/errors, questions, approvals, sub-agents, cancelled turns, tool calls that write, shell
  commands and any tool that failed.
- Persist in `localStorage` as one global preference (`howlness.verbose`), default **off**, restored in
  `store.svelte.ts` next to the other persisted keys.
- Show a single quiet line ("N hidden · verbose") where the hidden rows were, so nothing looks lost.
- Place the toggle next to the metrics line in the composer foot, not in the pickers row (that row is for
  what shapes the next prompt).

### 3. Permissions picker

- Options, left to right: **Allow all** (default), **Ask** (approval card for anything but reads),
  **Read-only** (refuse writes). Labels short; the tooltip says what each does in one sentence.
- UI: a fourth picker in `Pickers.svelte` right of skills, using the existing `hl-picker-*` markup and
  `apply()`/`store.setPick()`.
- Store: `picks.approvals` (`'all' | 'ask' | 'readonly'`), persisted like the other picks, sent on create and
  through `/api/sessions/:id/config`.
- Engine: an optional per-session override that wins over the global `approvalPolicy` for that session. Keep
  the global policy's deny patterns and sensitive-path guard intact in every mode — the picker changes `mode`
  only. `classify()` decides as it does today; the session host resolves mode from the session override when
  present.
- Done when Ask produces approval cards on a shell command and Allow all does not, in the desktop window.

### 4. Layout

- Prompt element: find the padded wrapper above the diff in the screenshot (`.ws-prompt` 12px, `.hl-composer`
  paddings, `.rich` margins, the draft/quote blocks) and reduce the one that is actually huge — measure in the
  running app, do not guess.
- Right clipping: the pane clips chips/text under the scrollbar. Give the messages column `min-width: 0` where
  it is a grid/flex child, and remove any fixed/oversized `min-width` or negative margin that pushes content
  past the edge.
- Horizontal scroll: the chat must be `overflow-x: hidden` and no descendant may widen it. Long lines in diff
  and `pre` blocks scroll inside their own block (already the intent of `.rich-difflines`), so the fix is
  `min-width: 0` on the wrappers plus `max-width: 100%` on the wide children, not `white-space: normal`
  (diffs must not wrap).
- Done when a 700px-wide pane shows no horizontal scrollbar anywhere in the chat and no clipped chip.

### 5. Copilot credits

- ACP gives tokens, not credits, so derive the credit figure from what we already record: the model's Copilot
  billing multiplier (`copilotUsage`, e.g. `1x`) applied to the tokens the CLI reported, with the per-model
  price class when present. State the formula in one comment and in the UI tooltip ("estimated from tokens ×
  model multiplier"), never invent a currency.
- Engine: record `credits` on the session record next to `costUsd` (Copilot only), publish it on the `usage`
  event and `SessionSummary`, and add it to `cost.ts`'s per-step roll-up (a session contributes USD or
  credits, never both; keep `ChangeCost` additive with a `credits` total).
- UI: replace the literal "Copilot tokens" text with the credit figure in the metrics line and the session
  chips, keeping tokens in the tooltip; show the change total in the OpenSpec panel.
- Done when a Copilot session shows a non-zero credits figure after a turn and an OpenSpec change with two
  Copilot sessions shows their sum.

## Notes

- Wire types go in `packages/protocol`; this branch needs a real `npm install` (done via
  `node scripts/worktree.mjs install session-ui-polish`) because `@howlness/protocol` is a workspace package.
- Approval semantics live in `apps/engine/src/policy.ts` and are backend-neutral; do not special-case Copilot
  in the UI.
- The Electron window is the product: check steps 2–5 in `npm run app`, not only in the browser.

## Outcome: where the build differs from this plan

- **Permissions options** are **Allow all / Allow reads / Always ask**, not the planned Ask/Read-only pair.
  `readonly` already existed as the global `approvalPolicy.mode` and is a bigger change than a picker item;
  "Allow reads" (writes and shell ask) is the useful middle. The override is per session
  (`SessionRecord.approvals`) and merged in one place, `policyFor()` in `apps/engine/src/policy.ts`.
- **Credits are read, not estimated.** The plan assumed tokens × model multiplier, which would be a guess.
  `copilot help billing` (CLI 1.0.116) states AI credits are token-priced and that the CLI's own
  `session.usage_checkpoint` events carry `totalNanoAiu` (10⁹ nano-AIU = 1 credit). The engine reads the last
  checkpoint from `~/.copilot/session-state/<copilotSessionId>/events.jsonl` and reports credits, no formula.
- **The horizontal overflow was not the chat.** Measured at 760/900/1100px, the chat pane, thread,
  `.ws-messages`, tool cards and composer all had `scrollWidth === clientWidth`. The 12px document overflow
  came from the top bar's `.hl-tabs` min-content inside `.hl-page`; fixed with `min-width: 0` plus `overflow-x:
  auto` on `.hl-top`. The clipped right edge and the cramped composer came from `.hl-pickers` wrapping to two
  rows, so the picker row no longer wraps and the permissions picker closes it.
- **The padded prompt element** in the screenshot was the approval card's `.ws-banner`, not `.ws-prompt`; its
  padding was tightened with the tool-card padding in `overrides.css`.
