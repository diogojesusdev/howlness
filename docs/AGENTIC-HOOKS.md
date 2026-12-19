# Agentic hooks

Agentic hooks let the user attach their own checks and follow-ups to the moments of a session: a prompt or a command
runs at a trigger (a tool call, the agent's final answer, a budget, a schedule…) and may allow, deny, rewrite, redo or
act. They are built in **Configure → Agentic hooks**, stored as files the user owns, and run as small hidden "hook runs"
the chat names and lets the user open.

Decided with the user on 2026-12-14. howlness ships **no** hooks: the use cases below are the yardstick the design is
checked against, not built-in content.

## 1. Decisions

| # | Question | Decision |
|---|---|---|
| H1 | Where do hooks live? | One Markdown file per hook in `~/.howlness/customize/agentic-hooks/<id>.hook.md` (YAML frontmatter + the prompt as the body). `~/.howlness` is the new home of everything the user adds: agents, skills, MCP servers and hooks (§5). |
| H2 | How does a hook that uses a model run? | As a hidden **hook run**: a one-shot model call when it needs no tools, else a hidden child session. The chat shows one compact row per trigger that fired, naming every hook; a click opens the outcome, response, prompt, and available model usage. |
| H3 | A hook rewrote the reply: what does the user see? | The rewritten text. The original stays on the message, shown by a button next to the info and quote buttons. |
| H4 | Which triggers? | All of §2, in the first version. |
| H5 | What if a hook fails, times out or answers nonsense? | **Fail-open**: the hook is skipped, the session carries on, and the hook row says why (`timed out`, `failed: …`). No hook can block a session by breaking. |
| H6 | Default model and settings of a hook | `auto`: the fastest good model the backend has — Claude Haiku (newest offered), then Gemini Flash, then GPT mini (DeepSeek Flash for the DeepSeek backend); on the Copilot backend the CLI's Haiku, then GPT mini. PI hooks try their own provider first, then the other PI provider, then Copilot; Copilot hooks never fall back to OpenRouter, and an explicitly configured non-Copilot model is skipped with an error. Scheduled and manual runs without a session use the configured default backend. Effort **low**, context capped at **64k** (the hook only sees what it is given, not the session's history), tools **none**, timeout **60 s**. All editable per hook. |
| H7 | Where does a hook run? | A **scope** per hook: all workspaces, or *only* / *all except* a list of repos and folders. A repo is picked with the remote repo picker and matched by its remote (`host/owner/name`), so every clone and worktree of it counts. A switch decides whether sessions with no workspace count. |
| H8 | Can the user be overwhelmed by options? | The editor only offers what fits: each trigger declares its actions and filters (§3), and the editor shows nothing else. Advanced settings (timeout, redo limit, priority) are folded away. |
| H9 | How does a session know about hooks? | A built-in skill, `agentic-hooks`, explains the concept, the file format and the trigger/action matrix, and tells the agent to link the user to the tab (`howlness:settings/app/hooks`). Sessions can create and edit hook files with their normal file tools. |
| H10 | How does the user start a hook without knowing the format? | The tab lists hooks first. **New hook** opens a separate **brainstorm** composer: *When should it run?*, *What should it do?*, *Anything else?*, each optional, with the usual model/effort/persona pickers. **Brainstorm agentic hook** starts a session with no workspace; **Build manually** opens the hook editor. Existing hooks still edit inline. |
| H11 | Loops | A hook's own runs never fire hooks. `redo` is capped per prompt (`maxRedo`, default 2). A hook that sends a message cannot be fired again by the turn that message starts (same trigger, same hook). |
| H12 | Two hooks on one trigger | They run in `priority` order (high first). A `deny` wins over everything; the first `rewrite`/`modify-args` is applied and the next hook sees the result. |
| H13 | Can a hook widen permissions? | No. `tools: session` gives a hook run the session's folder and approval mode, never more; a hook run cannot answer an approval card, so a call that would ask is refused. `allow` on `approval-requested` only answers that one card. |

### 1.1 Spike results (the two open items)

- **Rewriting a tool call's arguments.** PI: proven — the `tool_call` hook changes `event.input` in place (the engine
  already sets `timeout` this way, `shellTimeout` in `pi/permissions.ts`). Copilot CLI: ACP permission requests can only
  allow or reject. Decision: on Copilot, `modify-args` becomes a refusal whose reason carries the corrected call, and the
  session is told it after the turn ends (the CLI ends a turn after a refusal), so the agent repeats it with the
  correction.
- **Context threshold on the Copilot backend.** Proven: the CLI's `usage_update` carries `used` and `size`, which the
  engine already turns into the `context` event (`#setContext`). Both backends fire `context-threshold` from that one
  place. Compaction is seen on both (`compaction_start` / `compaction_update`).

Known gap, unchanged: Copilot CLI tools that never ask for permission (most reads) are invisible to `before-tool-call`.

Output checks keep the session working until they finish. The final answer is added to the chat only after
`before-agent-output` accepts it; a redo replaces the pending answer instead of showing both attempts.
Rewrites keep the same message identity in the live chat and saved history, with the original available on that row.

## 2. Triggers

Grouped the way the tab groups them: by when they happen in a session.

| Group | Trigger | Fires when | Filters |
|---|---|---|---|
| Session | `session-start` | A session's first prompt is about to be sent | — |
| | `session-idle` | A session has been idle for N minutes after a turn | `idleMinutes` |
| | `session-end` | A session is archived or deleted | — |
| Prompt | `user-prompt` | The user (not the app) sends a message, before the agent sees it | `textMatches` |
| Tools | `before-tool-call` | A tool call is about to run (after the policy, before an approval card) | `tools`, `command`, `paths` |
| | `approval-requested` | A tool call is about to ask the user | `tools`, `command`, `paths` |
| | `after-tool-call` | A tool call finished | `tools`, `command`, `paths` |
| | `file-changed` | A tool call wrote or edited a file | `paths` |
| Output | `before-agent-output` | The agent ended its turn; its answer is not final yet | `textMatches` |
| | `after-agent-output` | The turn is over | `minTurnMinutes` |
| Work | `plan-changed` | The goal or todo list changed | — |
| | `subagent-start` / `subagent-end` | A sub-agent starts / ends | — |
| | `artifact-published` | An agent published an artifact | — |
| | `review-finding` | A PR review run produced findings | — |
| | `openspec-before-step` / `openspec-after-step` | An OpenSpec stage session starts / ends | `steps` |
| Limits | `context-threshold` | The context passes N % of the window (once per crossing) | `percent` |
| | `budget` | A session's cost passes an amount, or a turn runs longer than N minutes | `usd`, `credits`, `minutes` |
| | `error` | A turn failed (after the engine's own retries) | `textMatches` |
| Git | `git-before-commit` / `git-before-push` | A session's shell runs `git commit` / `git push` | `command` |
| | `git-worktree-created` | A session got a new worktree | — |
| | `git-branch-changed` | A session's checkout moved to another branch | — |
| Time | `schedule` | Every N minutes, daily at a time, weekly, or by **Run now** | `every`, `at`, `day` |

Every trigger also takes the common filters: `sessionKinds` (work, review, Workspace Master, temporary, sub-agent),
`agents`, `backends`, and the hook's scope (H7).

## 3. Actions per trigger

| Action | What it does | Offered on |
|---|---|---|
| `allow` | Runs the call without a card | before-tool-call, approval-requested |
| `deny` | Refuses it, with a reason the agent sees | user-prompt, before-tool-call, approval-requested, subagent-start, openspec-before-step, git-before-commit, git-before-push |
| `ask` | Forces an approval card | before-tool-call |
| `modify-args` | Changes the call's arguments (PI; Copilot: §1.1) | before-tool-call |
| `rewrite-prompt` | Replaces the user's message before the agent sees it | user-prompt |
| `inject-context` | Adds a note the agent reads with its next request | session-start, user-prompt, before/after-tool-call, file-changed, approval-requested, plan-changed, subagent-start/end, artifact-published, openspec steps, context-threshold, git-before-commit, git-branch-changed |
| `edit-result` | Replaces a tool's result the agent sees (PI only) | after-tool-call |
| `redo` | Sends the agent back with feedback before the answer is final | before-agent-output |
| `rewrite-reply` | Replaces the answer the user sees (original kept, H3) | before-agent-output |
| `send-message` | Sends the session a message (starts a turn) | after-agent-output, session-idle |
| `run-command` | Runs the hook's shell command in the session's folder | everything but approval-requested and review-finding |
| `notify` | Desktop notification and a toast | everything |
| `write-memory` | Saves a line to the workspace's agent memory | session-start, before/after-agent-output, session-idle, session-end, context-threshold, openspec-after-step, schedule |
| `update-todos` | Adds todo items to the session's plan | session-start, before/after-agent-output |
| `start-session` | Starts a new session in the same workspace | after-agent-output, session-idle, schedule |
| `create-artifact` | Publishes the hook's answer as an artifact | after-agent-output, session-end, schedule |
| `switch-model` | Puts the session on another model from its next request | context-threshold, budget, error |
| `compact` | Compacts the session's context now (PI; Copilot `/compact`) | context-threshold |
| `pause` | Stops the running turn | budget |
| `retry` | Retries the failed turn once | error |
| `drop-findings` | Removes review findings the hook names | review-finding |

The hook says which of its trigger's actions it may take. A hook with a prompt lets its model choose among them (§4); a
hook with no prompt takes them as written (a static `deny` with a `reason`, a `run-command`, a `notify`).

## 4. Hook file

```markdown
---
name: Secret guard
description: Refuses writes that contain a key or token.
enabled: false             # off when omitted; set true to opt in app-wide
triggers:
  - on: before-tool-call
    tools: [write, edit, bash]
when:
  textMatches: '(?i)(api[_-]?key|secret|token)'
actions: [deny]
scope:
  mode: all            # all | include | exclude
  repos: []            # host/owner/name
  folders: []
  noWorkspace: true
model: auto
effort: low
contextLimit: 64000
tools: none            # none | read-only | session
timeoutSec: 60
maxRedo: 2
priority: 0
---
Look at the content this tool call writes: {{tool.args}}.
If it contains a real credential (not a placeholder), deny it and say which line.
```

The body is the prompt. `{{…}}` variables are filled per trigger (the editor autocompletes them): `session.*` (title,
kind, cwd, branch, repo, agent, model, costUsd, minutes), `tool.name`, `tool.args`, `tool.command`, `tool.paths`,
`tool.result`, `prompt`, `reply`, `diff` (the uncommitted diff of the folder a git command runs in, following a `cd` or `git -C`; else the session folder; read only when used), `plan`,
`context.percent`, `error`, `artifact.title`, `artifact.text`, `step`, `command.output`, `findings`.

The hook model answers with one JSON object (anywhere in its reply, a fenced block is fine):
`{"decision": "allow|deny|ask|modify-args|rewrite-prompt|redo|rewrite-reply|edit-result|none", "reason": "…",
"text": "…", "args": {…}, "context": "…", "notify": "…", "memory": "…", "todos": ["…"], "message": "…",
"model": "…", "drop": ["…"]}`. Decisions and fields outside the hook's `actions` are ignored. A reply with no JSON is
`none` (fail-open).

## 5. The `~/.howlness` home

`~/.howlness/customize/` holds what the user adds: `agents/`, `skills/`, `mcp.json` and `agentic-hooks/`. App state
(sessions, clones, settings, the built-in skills) stays in the data folder.

- On the first start after the update the engine copies `agents/`, `skills/` and `mcp.json` from the data folder into
  `~/.howlness/customize/` (never overwriting) and writes a marker. The old copies stay, untouched, as a fallback: if
  the copy failed the engine keeps reading them.
- `HOWLNESS_HOME` moves the home. A dev or test engine with its own `HOWLNESS_DATA_DIR` uses `<data dir>/home`, so it
  never touches the user's real `~/.howlness`.

## 6. Use cases checked against the design

| Use case | How |
|---|---|
| Secret guard | `before-tool-call` on write/edit/bash, `textMatches`, `deny` (prompt or static reason) |
| Auto-format before commit | `git-before-commit`, `run-command` (`npm run format && git add -u`) |
| Human-readable PR description | `before-tool-call`, `command: gh pr create*`, `modify-args` (PI) / deny with the rewritten body (Copilot) |
| Spec-aligned code | `before-agent-output`, `sessionKinds`/`steps` or scope, prompt with `{{diff}}`, `redo` |
| Context saver | `context-threshold` 80 %, `write-memory` |
| Safe PR review | `before-tool-call`, `sessionKinds: [review]`, static `deny` on write tools |
| Session bootstrap | `session-start`, `run-command` (`gh run list …`) + `inject-context` |
| Scope fence | `before-tool-call`, `paths`, static `deny`, scope include list |
| Second opinion | `before-tool-call`, `command`, another `model`, `allow`/`deny`/`ask` |
| Human-readable summary | `before-agent-output`, `{{diff}}`, `rewrite-reply` appending a footer |
| Notify on finish | `after-agent-output`, `minTurnMinutes: 5`, `notify`, no prompt |

## 7. Milestones

| # | Milestone | Done when |
|---|---|---|
| H0 | This document | Decisions and spike recorded |
| H1 | `~/.howlness` home + migration | agents, skills, MCP read from `~/.howlness/customize`; copy-once migration with marker; old folder as fallback; `HOWLNESS_HOME` |
| H2 | Hook model, file store, catalog, API | `packages/protocol/src/hooks.ts` (triggers, actions, filters, variables, matrix); `features/hooks` store with parse/validate/save/toggle/delete; `/api/hooks*` routes; unit tests |
| H3 | Hook engine | Dispatcher with scope + filter matching, fail-open runner (one-shot or hidden session), decisions applied, loop guard, run records; every trigger of §2 wired into the session host, reviews, OpenSpec and the scheduler; unit + integration tests |
| H4 | Configure → Agentic hooks | Brainstorm composer, list grouped by trigger group, editor that shows only valid actions/filters, scope picker (remote repo picker + folders, include/exclude), autocomplete for tools/agents/models/variables, enable switch, Run now |
| H5 | Chat | Compact hook rows naming each hook; run dialog labels the outcome, trigger, run mode, whether the session waited, recorded actions, response, prompt, and available model usage; original-reply button on a rewritten message; hook runs hidden from the rail |
| H6 | Sessions know hooks | Built-in `agentic-hooks` skill, `howlness:settings/app/hooks` links, brainstorm session |

## 8. As built (2026-12-15)

All of H1–H6 are in. Where the code went, and what differs from the plan:

- **Engine:** `apps/engine/src/features/hooks/` — `format.ts` (file ↔ `HookDefinition`), `store.ts` (files, and the last
  400 runs in `<data>/hook-runs.json`), `engine.ts` (matching, scope, fail-open runner, decisions), `index.ts`
  (routes, scheduler), `skill.ts` (the built-in skill, generated from the catalog). The catalog and shared matchers are
  `packages/protocol/src/hooks.ts`. `SessionHost` calls the engine at each trigger (`#fireHooks`, `#hooksBeforeTool`,
  `#hooksAfterTool`, `#hooksBeforeOutput`, `#afterTurnHooks`), and `hookHost()` gives it the session-side actions.
- **Hook runs:** a hook with `tools: none` on PI is one `completeText` call, kept only as a run record (prompt, answer,
  decision). Any other run is a hidden session (`SessionRecord.hookRun`, left out of `records()`), deleted with its
  session or once the run log forgets it. The dialog omits the raw decision and transcript; model settings and credits
  are shown when recorded, so older runs may not have them.
- **Redo** continues the same turn (the session stays running); its feedback is a `from: 'hook'` message in the chat.
  `before-agent-output` runs while the session still reads as running, so Stop during it settles the turn.
- **Copilot:** results cannot be changed (`edit-result` does nothing) and `after-tool-call` notes arrive with the next
  prompt; `modify-args` and `deny` refuse and send the agent the reason once the CLI has ended the turn.
- **`review-finding`** fires once per finished review run, in the reviewing session, before the findings are saved.
- **`schedule`** runs once per included workspace, else once in the no-workspace folder; Run now does the same.
- **Not verified:** the desktop window (only the browser dev UI was looked at), a rewritten answer's eye button and a
  hidden-session run (both need a real model; the mock model answers one-shot calls with nothing, which shows the
  fail-open path instead), and the Copilot backend paths.

## 9. Lighter hooks, visible timing, an easier builder (design, 2026-12-15)

Decided with the user on 2026-12-15. Built the same day, with the changes listed in §9.9; milestones in §9.8.

**Why.** As built (§8), every hook on a trigger is awaited one after another, so even a hook that only leaves a
note holds up the tool call or the answer. Any hook with a prompt costs a model call or a hidden session, even when
"remind the agent of X" is all it needs. The chat row appears only after every hook has finished and shows no time:
while hooks run, the session just looks stuck. And the editor exposes many settings without saying what they add up
to.

### 9.1 Decisions

| # | Question | Decision |
|---|---|---|
| H14 | How does a hook run? | A new **run mode**, `runAs`, with four values (§9.2). `auto` (the default) picks one from the hook, as §8 does today. The new mode, `self-check`, hands the hook's prompt to the session's own agent as a reminder: no second model, no new session. |
| H15 | Does the session wait for a hook? | `wait: auto` (default) waits only for a hook that can change what happens next: a blocking action (§9.3) on a blocking trigger. Hooks that only advise run in the background, and their notes reach the agent when they are ready. `wait: yes` / `no` overrides it. |
| H16 | How often does a hook fire? | `frequency`: `always` (default), `once-per-turn`, `once-per-session` or `every-n` (with `everyN`), counted per session and hook. A fire it skips is silent: no run and no chat row. |
| H17 | How does a prompt name the trigger's values? | With **references**, not `{{…}}`: a new **Agentic hooks** group in the `/` reference menu (§9.4). `{{name}}` keeps working in files, as an alias. |
| H18 | Does a hook row show time? | Yes. The row appears when the first hook starts. Each hook shows a live timer while it runs and its duration once done. The trigger shows its total wall time, in the same format as tool cards (§9.5). |
| H19 | How does the user see what a hook can do and build one well? | The editor reads as a sentence (*When … check … then …*). The run mode is chosen from four cards that show cost and delay. A plain-English summary and a lint stay in view, and **Try it** replays a real event without acting on it (§9.6). |
| H20 | Do agents help build and judge hooks? | Yes. The built-in `agentic-hooks` skill gains a review checklist, and sessions get a read-only `agentic_hooks` tool: list, lint, recent runs, dry run. Hooks can be referenced in the chat composer, and the editor has a **Review with an agent** button (§9.7). |

### 9.2 Run modes (H14)

| `runAs` | Card title | What runs | Can take | Cost / delay |
|---|---|---|---|---|
| `inline` | Reminder | Nothing: the hook's fixed texts, with references filled in | `inject-context`, `notify`, `run-command`, fixed `deny`/`allow`/`ask`, `write-memory`, `update-todos` | Free, instant |
| `self-check` | Ask the agent | The prompt goes to the session's agent as a `<hook_reminder>`, the same path as hook notes (PI: steered into the running turn; Copilot: with the next prompt) | Only advisory effects (see below) | The session model's tokens; never waits |
| `oneshot` | Quick check | One call to the hook model, no tools (today's PI path) | Every action of the trigger | Small model, about 1–3 s |
| `session` | Full check | A hidden session with the hook's `tools` (today's other path) | Every action of the trigger | Slowest; tools and transcript |

- **`auto`** resolves like this: no prompt → `inline`; prompt with `tools: none` → `oneshot`; any other prompt →
  `session`. It never picks `self-check`, which the user must choose.
- **`self-check` is advisory.** Its answer is not parsed, so it cannot deny, rewrite or allow. The editor shows only
  the actions it can take:
  - `inject-context` on any trigger that offers it.
  - On `before-agent-output` it works as a *redo without a judge*: the reminder sends the agent back once ("before you
    finish, check that …"). It counts against `maxRedo` and fires at most once per turn.
  - On `after-agent-output` it is a `send-message`.
- **The `oneshot` path on Copilot.** A Copilot model still needs a hidden session and retains its session setup.
- **Fixed texts in `inline` hooks are filled in.** Today `reason`, `context`, `message`, `notify`, `memory` and
  `command` are sent as written. From now on, references are filled in (§9.4), so an `inline` hook can say "you just
  edited ⟦hookvar:tool.paths⟧; run the tests for it".

### 9.3 Waiting (H15)

- **Blocking actions:** `allow`, `deny`, `ask`, `modify-args`, `rewrite-prompt`, `rewrite-reply`, `edit-result`,
  `redo`, `drop-findings`, and `run-command` on a blocking trigger (a formatter before a commit must finish first).
- **Advisory actions:** everything else, for example `inject-context`, `notify`, `write-memory`, `update-todos`,
  `create-artifact` and `send-message`.
- **With `wait: auto`,** the session waits only for hooks whose enabled actions include a blocking action, on a
  trigger whose catalog entry is `blocking`.
- **Order on one trigger:** the waited-for hooks run first, in `priority` order (H12 unchanged). The background ones
  start at the same moment and run in parallel. Their notes go through `#hookNotes` whenever they arrive.
- **A background note that misses its turn** waits for the next request, as Copilot notes already do. It is never
  dropped.
- **Background hooks keep the same guarantees:** `timeoutSec`, fail-open (H5) and the loop guard (H11) still apply.
- **`wait: no` on a hook with a blocking action** is rejected by the lint. A refusal that arrives after the call has
  run is meaningless.

### 9.4 References instead of `{{…}}` (H17)

There are two new reference kinds in `packages/protocol/src/refs.ts`, both in a new group, `hooks` (label **Agentic
hooks**, menu words `hook`, `hooks`, `var`, `value`):

| Kind | Token | Offered in | Means |
|---|---|---|---|
| `hookvar` | `⟦hookvar:tool.args⟧` | The hook editor's prompt and fixed texts only | A value the trigger hands the hook; the engine replaces the token with the value before the hook runs |
| `hook` | `⟦hook:secret-guard⟧` | The chat composer (every session) | One of the user's hooks; the references table gives the agent its file path |

- **What the menu lists.** In the editor, the group lists only the values *every* chosen trigger fills
  (`HOOK_SESSION_VARIABLES` plus each trigger's `variables`, intersected). Each value has a one-line description and
  an example. The other groups stay available, so a prompt can also point at a spec file or a skill. Those references
  get the normal references table the engine already adds (`references.ts`), now in one-shot prompts too.
- **Changed triggers.** If the triggers change, a chip whose value is no longer filled is drawn as an error. The lint
  names it.
- **Compatibility.** Files may still say `{{tool.args}}`. The parser accepts both forms. The editor turns `{{…}}` into
  chips on load and saves tokens. Agents are taught the token form (§9.7). The `diff` value is still read only when
  it is used.

### 9.5 Timing in the chat (H18)

- **Protocol.** `HookRunSummary` gains `state: 'running' | 'done'` and `startedAt`. The `hook` timeline item gains
  `startedAt` and `endedAt`. The engine appends the row when the first hook on the trigger starts, then replaces it
  (`timeline.update`) as each hook finishes. A background hook updates its row even after the turn has moved on.
- **Row.**
  - Each hook chip shows a spinner and a ticking time while it runs (`Secret guard · 1.4 s`), then its outcome and
    duration.
  - At the end of the row: the trigger's total wall time, and `· waited` when the session was held. Background hooks
    run in parallel, so the total is wall time, not the sum.
  - Durations use `fmtDuration`, like tool cards.
  - The row is one quiet line with no box around a run, drawn like the chat's other quiet rows (a step group's head, a
    setting applied now): a hook firing before every tool call must not double the height of the thread.
  - Below the chat's verbose mode (`focus`) only the rows the reader has to answer for stay: a hook run that was
    `denied`, `failed`, `redo` (work sent back) or `asked` the user, and one still running (`isQuietItem`). A row whose
    runs only passed, `noted`, `acted`, `changed` the args or prompt, rewrote the answer or did `nothing` is hidden with
    the reasoning — the tool card or the message already shows what it did — and counted in the verbose toggle's
    "N rows hidden by this view". A refused call still shows its *switch the hook off* buttons there.
- **Session status.** While the session waits on hooks, its status reads *Running hooks…* instead of looking idle.
  Stop cancels waiting hooks (fail-open: the call goes on as if they had answered `none`).
- **Run dialog.** It opens on a running hook and follows it live, including the hidden session's transcript.

### 9.6 Making the power easy to use (H19)

The editor guides the user from what they want to the settings, instead of starting from a form:

1. **Recipes.** Next to the brainstorm composer, a gallery of starting points taken from §6 (Secret guard, Format
   before commit, Remind after edits, Spec check before answering, Notify on long turns…). A recipe opens the editor
   prefilled and installs nothing until the user saves. (Superseded by §9.9: howlness now ships eleven hooks, on by
   default.)
2. **A sentence, not a form.** The editor has three steps:
   - **When:** the trigger and its filters.
   - **Check:** the run mode cards with cost and delay, then the prompt or fixed texts.
   - **Then:** the actions the trigger and mode allow.
   Each step offers only what fits (H8). Wait, frequency, timeout, priority, model and tools are under **Advanced**,
   each with its current value shown folded.
3. **Plain-English summary**, always in view and also the description in the hook list. It comes from one protocol
   helper, `describeHook()`, which the skill and the tool use too. For example: *"Before every `bash` call in
   acme/api, a small model checks for secrets and may refuse the call. The session waits up to 60 s. Runs every time."*
4. **Lint**, also one protocol helper, `lintHook()`, shown inline next to the field it is about:
   - **Errors:** a value the triggers do not fill; `wait: no` with a blocking action; a `self-check` with blocking
     actions.
   - **Warnings:** a waited-for model hook on a busy trigger with no filter ("adds about 2 s to every tool call"); a
     `self-check` or `inline` reminder on a busy trigger with `frequency: always`; a prompt that never says when to
     answer `none`; `tools: session` without a need.
5. **Try it.** Pick a recent real event of the same trigger from any session (the run log and timelines have them),
   or fill sample values. The hook runs **dry**: the decision, notes, duration and cost are shown and nothing is
   applied. Run now stays for `schedule`.
6. **List rows** show each hook's mode, whether it waits, and the last week's fires, average duration and cost, so a
   slow or noisy hook stands out.

### 9.7 Agents build and judge hooks (H20)

- **Skill.** The built-in `agentic-hooks` skill (generated from the catalog, §8) now also covers:
  - run modes, `wait` and `frequency`;
  - the `⟦hookvar:…⟧` tokens;
  - "prefer the cheapest mode that works": `inline`, then `self-check`, then `oneshot`, then `session`;
  - a **Review a hook** section, used when the user asks to judge one, with this checklist:
    - Is the trigger right?
    - Are the filters narrow enough?
    - Is this the cheapest mode?
    - Does it need to wait?
    - Does the prompt say when to act and when to answer `none`?
    - Is there a loop or a permission risk?
    - Does the frequency fit?
    - What do its recent runs show (failures, timeouts, durations, cost)?
    The agent answers with findings and an edited file to approve. It never writes without the user's yes (unchanged
    from §8).
- **Tool.** A read-only `agentic_hooks` tool for sessions (PI tool and Copilot MCP, like the other howlness tools)
  with four actions:
  - `list`: id, name, mode, summary;
  - `lint`: of a file, or of a draft text;
  - `runs`: the last N runs of a hook, with outcome, duration, cost and error;
  - `dry-run`: §9.6 step 5, given a draft and an event.
  It never enables, saves or applies anything.
- **Entry points.** In the editor, **Review with an agent** starts a no-workspace session with "Review ⟦hook:<id>⟧"
  and switches to it (like the brainstorm button). In any chat, `/hooks` lists the user's hooks as references.

### 9.8 Milestones

| # | Milestone | Done when |
|---|---|---|
| H7 | Timing | Running/done states, live row and dialog, `Running hooks…` status, Stop cancels waiting hooks; unit + integration |
| H8 | Run modes + wait + frequency | `runAs`, `wait`, `frequency` in the format, catalog, engine and lint; `self-check` on both backends; references filled in fixed texts; unit + integration |
| H9 | Hook references | `hookvar` / `hook` kinds and the **Agentic hooks** group; editor chips with a per-trigger list; `{{…}}` alias and conversion; unit |
| H10 | Builder | Recipes, three-step editor, mode cards, `describeHook`, inline lint, Try it (dry run), list stats; checked in the desktop window |
| H11 | Agents | Skill update, `agentic_hooks` tool on PI and Copilot, Review with an agent, `/hooks` in the chat composer |

### 9.9 As built (2026-12-15)

Decided with the user while building, and different from §9.1–§9.8:

- **Six run modes, not four.** `HOOK_RUN_MODES` in `packages/protocol/src/hooks.ts` holds each mode's label, a
  plain-words summary and its cost; the editor shows them as cards, and `resolveRunAs()` turns `auto` into one.

  | `runAs` | Card title | What runs |
  |---|---|---|
  | `inline` | Reminder | Nothing: the fixed texts, values filled in, go into the session's loop |
  | `self-check` | Ask the agent | The prompt goes to the session's agent as a `<hook_reminder>` note (`#hookNotes`); never waits |
  | `self-check-wait` | Ask the agent and wait | The same reminder, but the turn does not end until the agent has answered it: PI steers it into the running turn or refuses the answer once; Copilot refuses the answer once and the reminder goes with the next prompt |
  | `context-check` | Context check | One side call to the hook model with the session's recent conversation (PI `completeText`). On Copilot it runs as Quick check |
  | `oneshot` | Quick check | Unchanged. On Copilot it stays a hidden ACP session |
  | `session` | Full check | Unchanged |

  The lint rejects `wait: no` with a blocking action, and a `self-check` mode with a blocking action.
- **Howlness ships hooks** (reverses AH1 and §9.6 step 1). Ten experimental hooks in `apps/engine/src/features/hooks/builtin.ts`,
  every one **off** until the user turns it on: `no-force-push`, `run-tests-after-edits`,
  `keep-tasks-ticked`, `verify-before-done`, `answer-matches-the-spec`, `review-diff-before-commit`,
  `validate-the-change`, `dont-archive-unverified`, `context-almost-full`, `budget-warning`. Each carries a tag (any
  session, coding, OpenSpec). They are the `builtin` origin: read-only, listed under **Howlness** in Configure → Hooks,
  and switched on or off there (the switch is kept in the data folder, `builtin-hooks.json`). **Copy to my hooks** writes a user file with the
  same id, and the user's copy replaces the shipped one (the shipped row says "your copy runs").
  New hooks and hook files without `enabled` also start off. Existing explicit on/off choices are kept.
  For development, `HOWLNESS_SHIPPED_HOOKS=on` opts in to shipped hooks without a saved choice.
- **Secrets are checked at commit time.** `review-diff-before-commit` can refuse an agent's commit when it spots
  a secret. Howlness does not ship a per-tool Secret guard or install a native Git pre-commit hook for this check.
  Previously saved copies of Secret guard remain user hooks.
- **A refusal says where to switch the hook off.** The agent's copy of a hook's refusal (the tool result on PI and
  Copilot, a refused sub-agent, a refused OpenSpec step) ends with two links: `howlness:settings/app/hooks/<id>`
  (Configure, everywhere) and `howlness:settings/workspace/hooks/<id>` (Workspace settings → Capabilities, this
  workspace only), built by `hookDenyText()`. The chat's hook row shows the same two places as buttons under each hook
  that refused something (not for a dry run).
- **Every value, always.** The hook model always gets every value of the trigger plus the session references in one
  values block, whether or not the prompt names them. `⟦hookvar:name⟧` (the editor's insert buttons) and `{{name}}` both
  fill in a value in place.
- **Per-workspace switch.** Workspace settings → Capabilities has an **Agentic hooks** tab, like skills, agents and MCP
  servers: On/Off per hook, "overrides global" and a reset arrow (scope capability kind `hook`, keyed by origin).
  A workspace follows the app setting unless you save its own choice here.
- **Configure → Hooks.** The card is called **Hooks**, with **Your library** and **Howlness** tabs. Rows show the
  triggers, mode, whether the session waits, the frequency and the tag. **Build a hook manually instead** opens an empty
  editor next to the brainstorm composer. Shipped hooks open read-only in the editor with **Copy to my hooks**. **Try
  it** runs the draft dry (`POST /api/hooks/dry-run`) against sample values.
- **Chat row.** Each hook shows a spinner and a live timer while it runs and its duration after; the row ends with the
  total and whether the session was held ("held 1.2s") or not ("background · 1.2s"). The run dialog shows the mode,
  whether the session waited, and "dry run".

Not built (left for later): the read-only `agentic_hooks` session tool and **Review with an agent** (§9.7), the
recipe gallery (the shipped hooks take its place), picking a recent real event in Try it, the *Running hooks…*
session status, and the last-week stats on list rows. Shortcuts taken: `dont-archive-unverified` is a fixed refusal
with a reminder as its reason, and `keep-tasks-ticked` has no `when` filter.
