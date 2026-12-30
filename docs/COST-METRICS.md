# Cost metrics: plan

Show where money goes in a session, a workspace and the whole app, so users can spend less and howlness itself can be
made cheaper. Agreed with the user on 2026-12-30. **Recording and summaries (steps 1 and 2) are built; the views follow.** Pictures: [the designs](COST-METRICS-DESIGNS.md).

## 1. Decisions

| # | Topic | Decision |
|---|---|---|
| C1 | Core metrics, same at every level | Cost, cost per turn, cost by type, average context per call, time per turn. A turn runs from the user's message to the final reply, sub-agents included. |
| C2 | Backend | Workspace and app views show the selected backend only (as ADR-0103 does for the top bar). A session's breakdown shows the backend that session runs on. |
| C3 | Deleted sessions | Their spend stays in workspace and app totals, in a "Deleted sessions" row. A session's own figure still resets. **Changes ADR-0051**, so step 1 writes a new ADR. |
| C4 | Hints | A hint appears only when the user can act on it, and has a button that does it. Agent behaviour (too many calls, no sub-agents) goes under internals. |
| C5 | Habits | Advice that needs judgement (split the task, use the Workspace Master, another model for this kind of work) comes from the AI cost review. |
| C6 | Quality | An optional thumbs up or down per reply. No automatic scoring. |
| C7 | Money | Dollars only, at ADR-0099's rate. Copilot credits stay credits in storage. |
| C8 | Session view | A "Cost breakdown" tab in the side panel, next to Session artifacts. |
| C9 | Variants | Session B, hint A, workspace B, app B, internals B, AI review B. |
| C10 | Time periods | Day, Week, Month (default) and Year, always the time up to now. Any other span is picked by dragging on the chart or typing dates. One control for the workspace and app views. |

## 2. What the backends report

| Figure | Pi | Copilot |
|---|---|---|
| Cost per call | yes | yes, in credits |
| Input, output, cache read and cache write tokens | yes | yes, in the CLI's `events.jsonl` (`session.usage_record`); howlness does not read them there yet |
| Reasoning tokens | when the provider sends them | yes |
| Tool definition tokens | estimated from the text | yes, one total per call |
| Model, effort and context window really used | yes | yes |
| Time to first token | not recorded | yes |

A figure that was not reported says "not reported", never zero.

## 3. How cost is split

"What you paid for" has seven parts: tool results, tool calls, tool definitions, system prompt, messages and
instructions, written output, reasoning.

1. Output cost is split between reasoning and the rest by their tokens.
2. Input cost (new input, cache reads, cache writes) is split by what is in the context: the length of each part,
   scaled to the token total the backend reported.
3. A compaction, fresh context or trim starts the count again from what is left.

Part 2 is an **estimate** and is labelled so. It treats cached and new tokens alike, so a part that was just added
is slightly undercounted. Images and carried-over reasoning are not measured separately. If the parts of a session
add up to less than its known cost (Copilot can bill work outside the per-call records), the rest is shown as "Other".

## 4. Steps

Each step lands on its own and is useful alone. Step 1 comes first because history only starts when it lands.

### Step 1: record every model call

- `apps/engine/src/usage-ledger.ts`: one line per model call, appended to `usage/YYYY-MM.jsonl` in the data folder.
  Fields: time, backend, workspace, session, parent session, turn, kind of work, model, effort, context limit or tier,
  Smart compact on or off, tokens by type, cost or credits, duration, outcome (done, failed, stopped), size of each
  context part.
- **Numbers, ids and tool names only.** No message text, paths or commands. It stays on the machine.
- Pi: write it in `#usage` (`sessions.ts`), including compaction calls. Copilot: extend `copilot/credits.ts` to
  return the tokens, timing and usage id of each record; the usage id stops a call being counted twice after a restart.
- Record howlness's own calls too (Auto approval, hooks, recaps, Sessions Tracker), marked as howlness's.
- Record the size of each `harnessSections` part and of the tool definitions by source, once per session start and
  app version.
- Write the ADR for C3 and point the workspace total in the header at the ledger.
- **Done when:** the ledger's total equals the session's own cost on both backends (mock Pi and the fake ACP), also after
  a restart, a compaction, a deleted session and a backend switch.

### Step 2: summaries

- Types in `packages/protocol` (needs a worktree made with `--install`).
- `GET /api/costs?level=session|workspace|app&id=&from=&to=&bucket=hour|day|month&groupBy=`: totals, per turn, per bar, by
  part, by tool, by session, by setup, each with its share per bar so the page can follow a drag without asking again. The
  period before comes with it. Bars follow the computer's own time zone, also over a clock change. Summaries are cached per month file, so opening a page does not read everything again.
- **Done when:** a year of generated records (about 40,000 calls) answers in under 300 ms.

### Step 3: the session's Cost breakdown

- A tab in `RightPanel.svelte`. The session's cost in the header becomes a button that opens it.
- ADR-0049 says the side panel appears only when it has something to show. So the tab appears once the user opens it, and
  a workspace without artifacts gets no permanent strip.
- Chart pieces (stacked bar, columns, line) go into `lib/ui` with theme tokens, a README entry and a kit page entry.

### Step 4: the workspace and app views

- Workspace: a "Cost" view. The tab row is already full, so narrow windows move it into More like the others.
- App: today's cost in the top bar becomes a button that opens the Cost page, with Overview, Compare and howlness internals.
- Compare groups turns by model and effort, context limit, or Smart compact. It always shows the number of turns, greys out
  a setup with fewer than 10, and says that harder tasks often get the stronger model.

- Time control (C10), one component in `lib/ui`: bars per hour up to 2 days, per day up to 2 months, per month beyond that.
  A drag, a click and the arrow keys (Shift extends, Enter zooms in, Escape clears) all pick a span. The choice is kept while
  the user moves between the tabs, and "Review costs with AI" starts with the same span.
- Without a full period before, it says so instead of showing a misleading "more".
- Recording starts with step 1, so Year fills up over time. The chart marks the day recording began.

### Step 5: hints

| When (starting values, to be tuned) | Button |
|---|---|
| A turn cost at least $1 and three times the session's usual turn, with over 150K tokens of context | Lower context limit |
| The next message would carry over 150K tokens and the cache has expired | New session, or Compact |
| Smart compact is off and the context is over 100K | Turn on |

- At most one per session, after a turn ends, never while the agent works. A switch in Settings turns them off.
- "Lower context limit" sets the token cap on Pi and the default context size on Copilot. It says that the agent may forget
  earlier details, and it does not show when the limit is already low.
- No model call decides a hint, so hints cost nothing.
- **Done when:** replayed over real logs, hints show in well under one session in ten.

### Step 6: review costs with AI

- A button on the workspace and app views opens a new session with a prompt to edit. Nothing runs until the user sends it.
- That session gets one read-only tool, `read_costs`, on both backends. It answers with the summaries of step 2 and
  the internals. A workspace review sees only that workspace. `read_session` shows what an expensive session was doing.
- No other session gets the tool, because each tool definition is paid for in every session that has it.
- The report shows where the money went, what was avoidable, and what to try, with how sure it is and what the user would give up.

### Step 7: howlness internals

- The size of every howlness instruction, tool definition source, repo instruction and skill; what each costs; what changed
  since the last version; what howlness spends on its own calls.
- "Copy as JSON", and "Start a session" with a prompt to make howlness cheaper.
- howlness's own text is measured exactly in characters and shown in estimated tokens. Copilot gives only one total for its own
  prompt and one for all tools, so the split of tools by source is an estimate there.

### Step 8: thumbs up or down

- Two quiet icons with the other actions on a reply. Compare then shows the share of thumbs up for each setup.

## 5. Checks

- Unit tests for the split, the summaries and each hint rule; integration tests for the ledger on both backends.
- Only the mock model and the fake Copilot: tests never spend the user's credits.
- Each screen at 1440 and 900 px wide, with no data, one turn and very long names.
- The time control in every period, by mouse and by keyboard; the bars always add up to the total shown.
- The user looks at the result in the desktop window.

## 6. Not in this plan

- Budgets and spending limits (the "Budget passed" hook already exists).
- Running one prompt on two setups for a fair test. Worth doing after Compare has been used.
- Costs of sessions on a shared server: the first version covers this computer only.
- Filling in older sessions from Copilot's logs. Possible for sessions whose log still exists; decide after step 1.
