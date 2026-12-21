# OpenSpec in howlness — implementation plan

Status: **draft** (2026-12-08) · design: [OPENSPEC-DESIGN.md](OPENSPEC-DESIGN.md)

Five phases, each one landable on its own through `node scripts/worktree.mjs land <slug>`, each leaving `main`
green and the feature usable. Estimates are rough single-developer days, agent-assisted.

| Phase | Outcome | Estimate |
|---|---|---|
| 0 | Decision recorded, fixtures, CLI JSON shapes known | 1–2 d |
| 1 | Detect stores; read-only OpenSpec tab (changes, artifacts, tasks, deltas, specs, validate) | 8–10 d |
| 2 | Stage actions start tagged sessions; gates, prompts, skills, editing tasks | 8–10 d |
| 3 | Workspace Master tools; Sessions tab in OpenSpec mode (change groups, Workspace Master card, change progress panel, stale checks) | 6–9 d |
| 4 | the legacy tool extras: Open PR, target repos, code-check staleness, summaries, logs, CLI/skill updates, custom stages | 10–15 d |
| 5 | the legacy tool retirement parity: OpenSpec, Harness and PR Reviews gaps that gate removing them from the legacy tool | 10–20 d |

Use `--install` for worktrees of every phase: each touches `packages/protocol`.

---

## Phase 0 — Decision and groundwork

**Slug:** `openspec-phase0` (docs + fixtures only)

1. **PLAN.md:** move "OpenSpec workflows" out of the 1.0 non-goals into a new milestone, and reword §11.9 as in
   the design §1. Link both OpenSpec docs from PLAN.md §15.
2. **Fixtures** in `apps/engine/test/fixtures/openspec/`:
   - `tdd-store/` — copy of a real store shape: `.openspec-store/store.yaml`, `openspec/config.yaml`
     (`schema: tdd-workflow`), `openspec/schemas/tdd-workflow/schema.yaml`, two active changes (one at Design, one
     mid-Apply with `review.md` APPROVE_WITH_CHANGES), one archived change, two capabilities in `openspec/specs/`
     with requirements, and one delta with ADDED/MODIFIED/REMOVED/RENAMED.
   - `default-schema/` — a plain `openspec init` project (proposal/specs/design/tasks), one change.
   - `not-openspec/` — a folder with an unrelated `openspec.txt` file, to test against false positives.
3. **CLI shape capture:** run `openspec list --json`, `status --all --json`, `validate --all --json`,
   `show <change> --json` and `archive --json -y` (on a temp copy) against the fixtures with CLI 2.3.x. Save the
   outputs under `fixtures/openspec/cli-2.3/` as the contract the parser tests use.
4. **Spike (½ day):** recursive `fs.watch` on Windows for `openspec/` — check events on create, rename (archive
   move) and delete, and the debounce value.

**Done when:** PLAN.md updated; fixtures and CLI captures committed; the watch spike result is noted in the design
§4.2.

---

## Phase 1 — Detection and read-only OpenSpec tab

**Slug:** `openspec-browse`

### Engine

| # | Task | Files |
|---|---|---|
| 1.1 | Protocol types: `OpenSpecInfo`, `ChangeSummary`, `ChangeDetail`, `ArtifactInfo`, `TaskItem`, `ReviewVerdict`, `DeltaChange`, `SpecSummary`, `ValidationReport`; `Scope.openspec?`; WS event `openspec.changed` | `packages/protocol/src/index.ts` |
| 1.2 | `detect.ts`: `findRoot(dir)`, store id, schema name; per-scope cache; invalidate on scope add/remove | `features/openspec/detect.ts` |
| 1.3 | Attach `openspec` to scopes in `ScopeStore.list()`/`get()` via an injected resolver (core stays unaware of the feature: `ScopeStore` gets an optional `decorate(scope)` hook) | `scopes.ts` (hook only), `features/openspec/index.ts` |
| 1.4 | `schema.ts`: parse `config.yaml` + `schema.yaml` → ordered `{ id, generates }[]`; fallback default schema. Use the YAML parser already in the dependency tree, or add `yaml` | `features/openspec/schema.ts` |
| 1.5 | `parse.ts`: port `parseTasks`, `parseTaskItems`, `parseReview`; make `summarize` schema-aware (artifact order from 1.4; step bar Propose/Apply/Archive) | `features/openspec/parse.ts` |
| 1.6 | `delta.ts`: port `specDelta.js` verbatim, typed | `features/openspec/delta.ts` |
| 1.7 | `changes.ts`: list active/archived changes, title from `proposal.md`, detail (artifacts, tasks, review, delta files paired with main specs), list specs + requirements; path cleaning as in the legacy tool `cleanArtifactPath` (no `..`, stays under `openspec/`) | `features/openspec/changes.ts` |
| 1.8 | Artifact write with etag (sha1), 409 on mismatch | `features/openspec/changes.ts` |
| 1.9 | `cli.ts`: locate the binary (setting → `where`), Windows `.cmd` handling, `version`, `validate --json`, `doctor --json`; timeouts; defensive JSON parsing | `features/openspec/cli.ts` |
| 1.10 | Watcher: recursive `fs.watch` per root, debounce, `openspec.changed` publish, polling fallback, dispose on scope removal/shutdown | `features/openspec/detect.ts` |
| 1.11 | Routes `GET /`, `GET /changes/:change`, `GET /changes/:change/delta`, `GET /specs/:capability`, `PUT /file`, `POST /validate`; `register()` called once from `main.ts` | `features/openspec/routes.ts`, `main.ts` (one line) |

### Desktop

| # | Task | Files |
|---|---|---|
| 1.12 | Tab type `openspec`; tab shown only when `scope.openspec` | `store.svelte.ts`, `ScopePage.svelte` |
| 1.13 | `openspec.svelte.ts`: load list/detail, refresh on WS `openspec.changed`, keep the selected change per scope | `lib/openspec/` |
| 1.14 | `OpenSpecTab` + `ChangeList` (active with label and task progress, archived collapsed, specs) | `lib/openspec/` |
| 1.15 | `ChangeDetail` (read-only stage bar, artifact tabs rendered with `Markdown.svelte`, edit toggle with etag conflict message) | `lib/openspec/` |
| 1.16 | `TaskChecklist` (read-only), `DeltaDiff`, `SpecBrowser`, `ValidationPanel` | `lib/openspec/` |
| 1.17 | Rail badge for store scopes; "CLI not found" hint with install command | `ScopeRail.svelte`, `lib/openspec/` |

### Tests

- **Unit (vitest):** port `test/openspec.test.js` (minus PR discovery) and `test/specDelta.test.js`; new tests for
  `detect` (three fixtures), `schema` (tdd + default + broken YAML), `changes` (path traversal refused, etag
  conflict), `cli` (JSON parsing from the captured outputs; Windows command building).
- **Integration:** engine boots with a scope pointing at `tdd-store`; `GET /api/scopes/:id/openspec` returns two
  active changes and one archived; touching `tasks.md` emits `openspec.changed`.
- **E2E (Playwright):** the tab appears for the store scope and not for a plain folder; opening a change shows
  `tasks 3/7` and a delta with four kinds.
- **Desktop window:** check the tab in `npm run app:mock` (the Tauri window is the product).

**Done when:** a store folder added as a scope shows the OpenSpec tab, its changes, artifacts, tasks, deltas and
specs; edits save; validate shows results (or the CLI hint); a non-store folder shows nothing new; `npm run verify`
is green.

---

## Phase 2 — Stages: tagged sessions, gates and prompts

**Slug:** `openspec-stages`

### Engine

| # | Task | Files |
|---|---|---|
| 2.1 | `SessionRecord.openspec?: { change, stage }` + `SessionSummary.openspec`; persisted, returned by summaries; set through `create()` input (generic optional field, no feature import in core) | `sessions.ts`, protocol |
| 2.2 | `stages.ts`: port `STAGES` (Propose, Review, Apply, Update change, Code review, Code quality, Sync, Archive, plus Open PR as hidden until Phase 4), `STEPS`, `reviewGate`, `actionEnabled`, `actionClashes`, `actionRevisitable`, `nextAction`, `actionWaitText`, `coordinationGate`, `stageFollowUp`, `stageRuns`, `latestStageSessions`, `stepActivity`; rewrite templates with the new variables (design §4.5); drop Java/Figma/SonarQube specifics | `features/openspec/stages.ts` |
| 2.3 | `resolveStageSkill` over `listSkills(scope.path)` with origin mapping | `features/openspec/stages.ts` |
| 2.4 | `state.ts`: per-scope JSON (stage skill choice, edited templates, review override); global `openspec.stageDefaults` in settings | `features/openspec/state.ts`, `config.ts` (settings type only) |
| 2.5 | `runner.ts`: compose the prompt (full or follow-up), pick the preset (Apply → default + delegation note; Code review → `code-reviewer`), model/thinking from stage defaults, skills `[resolved]`, create the session with the tag; refuse server-side on `actionClashes`/gate with 409 + reason | `features/openspec/runner.ts` |
| 2.6 | `prompt.ts`: `OPENSPEC_GUIDANCE` for tagged sessions and a short store note for untagged ones. Injection: `sessions.ts` gets an optional `promptContributors` list, filled by the feature at register time | `features/openspec/prompt.ts`, `sessions.ts` (hook) |
| 2.7 | `ChangeDetail` now includes `actions: StageAction[]` (`{ name, step, enabled, waitText, running, lastRun, followUp }`), `next`, and the change's sessions | `features/openspec/changes.ts` |
| 2.8 | Routes: `POST /changes/:change/stages/:stage`, `POST /changes` (new change → Propose with a description), `POST /changes/:change/tasks/:line` (tick), `GET/PUT /settings`, `POST /changes/:change/review-override` | `features/openspec/routes.ts` |
| 2.9 | Re-publish `openspec.changed` when a tagged session changes state (so activity and run state update) | `features/openspec/index.ts` (subscribes to the hub) |

### Desktop

| # | Task | Files |
|---|---|---|
| 2.10 | `StageBar` with activity dots (`running`/`needs`) per step | `lib/openspec/StageBar.svelte` |
| 2.11 | Action buttons per step with tooltips (wait text), **Next** primary button, follow-up confirmation when revisiting, "Apply anyway" | `ChangeDetail.svelte` |
| 2.12 | Start-stage dialog: editable prompt preview, notes, preset/model override, skill picker (reuse `Pickers.svelte`) | `lib/openspec/StageDialog.svelte` |
| 2.13 | Change sessions list grouped by stage; click → Sessions tab; stage chip in the rail item | `ChangeDetail.svelte`, `ScopeRail.svelte` |
| 2.14 | "New change" dialog (description, optional id) | `lib/openspec/` |
| 2.15 | `TaskChecklist` (read-only; the panel must not write tasks.md — the agent ticks its own lines) | `TaskChecklist.svelte` |
| 2.16 | Per-scope OpenSpec settings panel: skill per stage, template editor with variables list, reset to default | `lib/openspec/OpenSpecSettings.svelte` |
| 2.17 | **OpenSpec panel in the Sessions tab (user-directed, 2026-12-08: "most of the information about openspec would just be right there while the user is working on his sessions on that folder, without him having to go to a separate tab").** In an OpenSpec scope the Sessions tab always has a collapsible, resizable side panel beside the chat: change picker (step label, task progress, New change) → `ChangeProgress` (step bar with activity, Next, actions) → review verdict → read-only task checklist → artifact chips that open documents in an overlay without leaving the tab → the change's sessions grouped by stage. The selected change follows the active session's tag, else the last picked, else the most recently modified active change. Starting a stage selects the new session in place. The OpenSpec tab stays for full browsing (specs, validation, archive) and shares the components | `ScopePage.svelte` (slot only), `lib/openspec/OpenSpecPanel.svelte` |

### Tests

- **Unit:** port `test/openspecStages.test.js` and the relevant parts of `test/workspaceSessions.test.js`; runner
  tests for prompt composition, preset choice, clash/gate refusal.
- **Integration (mock provider):** start Propose on a fixture change → a session exists with
  `openspec: { change, stage: 'Propose' }` and the composed prompt; a second Archive while Apply runs → 409.
- **E2E:** Next button starts the right stage and the new session is selected; a disabled Apply shows the review
  gate text; in the Sessions tab of the fixture store the panel shows harden-auth's step and tasks 3/7, and an
  artifact opens without switching tabs.
- **Prompt re-tune:** run Propose → Review → Apply end-to-end on the `tdd-store` fixture with a real OpenRouter model
  once; record what had to change in the templates.

**Done when:** a change can go from "New change" through Propose, Review, Apply and Archive entirely from the
Sessions tab's OpenSpec panel, with sessions tagged and gates enforced in the engine; `npm run verify` green.

---

## Phase 3 — Orchestration

**Slug:** `openspec-Workspace Master`

| # | Task | Files |
|---|---|---|
| 3.1 | `ToolHost.openspec?: OpenSpecBridge` (`status(change?)`, `runStage(input)`), set in `#toolHost` only when the scope is an OpenSpec root, via a contributor hook like 2.6 | `pi/tools.ts` (interface), `sessions.ts` (hook), `features/openspec/tools.ts` |
| 3.2 | Tools `openspec_status` (read-only digest: step, label, tasks, verdict/gate, sessions by stage with state, next action) and `openspec_run_stage` (`coordinationGate`, one per turn, `launchedBy`, tag, short name required) | `features/openspec/tools.ts` |
| 3.3 | Add both names to `CUSTOM_TOOLS` in `agents.ts` so user presets with a tool allowlist can name them (the builtin `Workspace Master` preset has no allowlist, so it gets them automatically) | `agents.ts` |
| 3.4 | Per-change Workspace Master: button in `ChangeDetail` → Workspace Master session tagged `{ change, stage: null }`; system prompt adds the adapted the legacy tool `workspaceMasterInstruction` (delegate, never edit; use `openspec` router skill read-only) | `features/openspec/prompt.ts`, `ChangeDetail.svelte` |
| 3.5 | Confirm that child-finished messages reach the Workspace Master as they do for the Harness Workspace Master; add the change digest to that message when the child is tagged | `sessions.ts` (if needed), `features/openspec/` |

**Sessions tab in OpenSpec mode (user-directed, 2026-12-08).** The Sessions tab is the primary OpenSpec surface:
Phase 2 (2.17) puts the OpenSpec panel there; Phase 3 adds the change groups, Workspace Master cards, stale checks and
Workspace Master status. The OpenSpec tab is only for deeper browsing.

| # | Task | Files |
|---|---|---|
| 3.6 | **Rail grouping:** in an OpenSpec scope, the session rail groups sessions by change (untagged sessions under "Other"), each group headed by the change name, its step label and task progress, with the per-change **Workspace Master card** first (open it, or start it if none) and every session showing its stage tag and state (running / needs you) | `ScopeRail.svelte` (generic group hook), `lib/openspec/` |
| 3.7 | **Checks and Workspace Master in the panel:** mount the Checks strip of 3.8 in the 2.17 panel right after `ChangeProgress`, plus an "Workspace Master" button for the selected change (open its Workspace Master, or start one) | `lib/openspec/OpenSpecPanel.svelte` |
| 3.8 | **Check staleness** (pulled forward from 4.3 for the scope's own repo): port `actionRunState`, `checkStates`, `checksToRun`, `orderChecks`/`moveCheck`, `CODE_CHECKS`. A check is `never` / `fresh` / `stale`: stale when the code changed after the last finished session of that check (5 s slack), where "code changed" = the newest of the last commit time on the change's branch and the mtime of uncommitted files, **excluding `openspec/`**. The strip shows ○ / ✓ / ↻ with tooltips ("Out of date: changed after the last run at …"), ticks the stale/never ones, and starts the ticked checks in parallel or one after another (order saved per scope). 4.1 later extends "code" to the change's target repos | `features/openspec/checks.ts`, routes, `lib/openspec/ChecksStrip.svelte` |
| 3.9 | **Workspace Master status in the chat:** the Workspace Master session's chat header shows the change it coordinates and which stage sessions it is waiting for ("Orchestrating… waiting for Review") | `lib/openspec/`, `ChatView.svelte` (slot only) |

**Tests:** unit for the digest text and the gate refusal; integration with the mock provider scripting an
`openspec_run_stage` call → tagged child session exists, `launchedBy` set; a refused Apply returns the gate text as
the tool result. Plus: unit tests for `checks.ts` (never/fresh/stale with the slack, `openspec/` excluded,
uncommitted files count, ordering); integration: a finished Code review session then a code commit → the check reports
`stale`; e2e: the panel's Checks strip shows ↻ for a stale check and ticks it, the rail shows the change group with
its Workspace Master card, and starting the Workspace Master from the panel selects it.

**Done when:** "Workspace Master, review the change and then apply it" drives Review, then Apply, on the fixture
store, and the Workspace Master reports each child's result; and from the Sessions tab alone the user can see each
change's step, what is running or waiting, and which checks are stale, and start the next stage or the stale checks.

*Status (Phase 3 landed):* all of 3.1–3.9 built; deviations and the hooks are in the design §4.6 and §4.9 "As built
(Phase 3)". With the mock model the Workspace Master starts a stage via `openspec_run_stage`, gets the gate text back
when it is closed, and is told when its child finishes; a real-model run of "review, then apply" was not done (no
key in the build environment), and the Tauri window was not checked (another howlness window was running).

---

## Phase 4 — legacy extras (pick in order of value)

Each item is its own small branch (`openspec-<item>`), so the user can stop at any point.

| # | Item | Depends on | Notes |
|---|---|---|---|
| 4.1 | **Target repos** for Apply/Code review: the store's workspace list (explicit setup, with a `REPOS.md` prefill button) and per-change picks, added as scopes; per-change worktrees on the recorded branch | 2 | Done: `repos.ts`, Code row with Prepare/Add/remove, `openspec_repos` tool, code stages gated (design §4.11) |
| 4.2 | **Open PR** stage + builtin `pr-description` skill (from the legacy tool's bundled `pr-description-title-writer`); PR chip on the change via `hosts.prFor` | 2 | Done: gated on a GitHub remote; PR chips in the Repos row and the change list |
| 4.3 | **Code-check staleness for target repos** (the scope-repo version moved to 3.8) | 4.1 | Done: one `CodeChange` per checked-out target repo; the strip names the repo that changed |
| 4.4 | **Custom stages** in settings + import of the legacy tool's SonarQube and Local env as examples | 2 | Templates are data already |
| 4.5 | **Questions and decisions log** per step and **corrections/retro** (`questionsMarkdown`, `correctionsMarkdown`) | 2 | Needs `ask_user` history per tagged session; a `record_decision` tool |
| 4.6 | **Human summary** document (port `humanSummary.js` minus Figma) | 2 | |
| 4.7 | **Cost per step** (`creditsByStep` on `costUsd`) | 2 | Small |
| 4.8 | **Store/CLI versions**: CLI update check, store skill version vs CLI (`openspec init` reference hashes), `npx … update` with confirmation | 1 | Port `openspecCli.js` |
| 4.9 | **Quick archive** via CLI next to the Archive stage | 1 | |

*Status (4.4–4.9 landed):* custom stages (library + per folder, import/export, SonarQube and Local env examples),
the questions/decisions log and retro with `record_decision`/`record_correction`, the Summary stage
(`summary.md` + `openspec-human-summary` skill), cost per step, store/CLI versions with confirmed updates, and quick
archive are built; deviations in the design §4.10. Not checked in the Tauri window.

---

## Cross-cutting rules for every phase

- **Core stays ignorant.** Only these core edits are allowed: the protocol types, one `register()` call in
  `main.ts`, the `ScopeStore` decorate hook, the `SessionRecord.openspec` field, the `promptContributors` and
  `toolHostContributors` hooks, the tab entry in `ScopePage`, and two tool names in `agents.ts`. Anything more needs
  a note in the design doc.
- **Strict TypeScript**, no `any` except at the PI `ToolDefinition` boundary (as `pi/tools.ts` already does).
- **Verify in the desktop window**, not only the browser: `npm run app:mock` for every UI phase.
- **Rebase often:** the `copilot-backend` worktree is touching sessions/presets in parallel.
- **Say what was not verified** in each landing commit body (for example "Windows network-drive watch not tested").

## Phase 5 — legacy retirement parity

The legacy tool will drop **all** interactive Copilot features: the OpenSpec workspace, the Harness tab and the PR
Reviews tab. Only its Automations stay, tracked in the legacy tool's own issue tracker.
Each item below is a gate on that removal: it must be done here, or explicitly accepted as dropped.

**OpenSpec workspace — not yet in Phases 1–4**

| # | Item | Notes |
|---|---|---|
| 5.1 | Memory: a per-scope (or per-store) agent memory with `memory_*` tools and a panel to view/edit it | Done: one memory per OpenSpec folder, `memory_save/update/delete/list` for tagged sessions, shown to every tagged session when it opens, Memory section in the Sessions-tab panel ([OPENSPEC-DESIGN.md](OPENSPEC-DESIGN.md) §4.12) |
| 5.2 | Local env / K8s env: stage that starts the change's services locally, `env.json` with start/stop/link controls, remote feature-branch services and ConfigMap links | Done: Local env and K8s env ship as optional stages (on by default, app-wide; the stage was renamed from Feature env and old saved settings still count for K8s env; a local-to-local link runs as a Local env session); the panel's Local env section reads `{env folder}/env.json`: services probed (port, health URL) with Start/Stop and Start all, file links with Link/Unlink (git-ignored files only), runbook and logs, feature-branch services and ConfigMap links read-only; commands only from env.json, only in the env folder or the change's checkouts. K8s env's cluster work happens only in its agent session ([OPENSPEC-DESIGN.md](OPENSPEC-DESIGN.md) §4.13) |
| 5.3 | Kubernetes MCP for sessions that need it (opt-in per preset or stage, not injected everywhere) | Done: one-click Kubernetes preset in the MCP settings (pinned `kubernetes-mcp-server` run through `npx`, fetched on first use, destructive tools disabled), attached only to sessions whose stage or preset lists it (generic `onRequest` servers + per-session `mcp` allowlist); the K8s env stage asks for it (§4.13) |
| 5.4 | SonarQube and Code quality stages as shipped custom stages, plus a `java-conventions` skill | Done: SonarQube ships as an optional check stage, on by default and turned off in Settings; Code quality stays built-in; builtin `java-conventions` skill referenced by Apply, Code review and Code quality for .java files (§4.12) |
| 5.5 | Code-review documents per change (one review file per repo, shown in the change) and review-comment triage of the change's PRs | Done: Code review writes one file per repo to `{review folder}`; the panel lists them with out-of-date marks and opens them in an overlay; the change's PRs show their open review comments with Triage, reusing the Source control tab's triage (§4.13) |
| 5.6 | Notifications and rail badges for stage sessions that need the user | Done: notifications of tagged sessions name the change and stage (`harden-auth · Review needs you`); the panel's change picker marks changes that need you; rail group dots already covered tagged sessions (§4.12) |
| — | Accepted as dropped: Jira auto-propose, Figma screenshots in summaries | Non-goals (PLAN.md §1) |

**Harness — close the open items of [PLAN.md](PLAN.md) §11.2–11.7**

| # | Item | Status |
|---|---|---|
| 5.7 | Chat: tool images, attachment/document extraction, next-step buttons, session links, metrics/context line | Done: tool images from PI, MCP and Copilot results with full-screen view; extraction, next steps and links already shipped; metrics line gained context used/window and skills ([PLAN.md](PLAN.md) §13 H1–H2) |
| 5.8 | Source control: PR-comment triage, commit/push handoff, safe worktree removal at parity | Done: review comments of a checkout's PR with reply/resolve, read-only triage session (`pr-comment-triage`), hand-off/edit/discuss; the legacy tool's commit-and-push request and next action; removal refuses unpushed work ([PLAN.md](PLAN.md) §13 H3–H7) |
| 5.9 | Workspace Master: launched-session UI and limits | Done: The legacy tool's per-turn and per-request limits with refusals (never a session that works or waits for the user), child-finished `howlness:` reports for every Workspace Master (OpenSpec adds its digest through a hook), launched list and "Orchestrating… waiting for" under the Workspace Master's header, nested rows and a badge in the rail ([PLAN.md](PLAN.md) §13 C1–C6) |
| — | Accepted as dropped: importing Copilot desktop app projects, show/hide in the Copilot app |

**PR Reviews — beyond the shipped first cut ([PLAN.md](PLAN.md) §11.10)**

| # | Item | Status |
|---|---|---|
| 5.10 | Stop a run; run history with interrupted runs | Done: stop, history (newest 10 + last completed), interrupted → resume/discard |
| 5.11 | Posted-review list with GitHub links; new-commit confirmation before submit | Done |
| 5.12 | Addressed checks and manual status for review threads | Done: check session + manual status for posted comments and GitHub threads |
| 5.13 | Read-only enforcement for reviewer sessions (policy, not only prompt) | Done for PI and Copilot ACP; gaps in [PLAN.md](PLAN.md) §13 |
| 5.14 | Ship `pr-review` and `pr-comment-triage` as builtin skills | Done; reviewer sessions use `pr-review` |

**Done when:** every row is checked or marked dropped, and the user has run one week of daily work in howlness
without opening the legacy tool's Harness, PR Reviews or OpenSpec tabs.

## Future work (not planned here)

The removal itself happens in the legacy tool and is tracked in
The legacy tool's own issue tracker. Its preconditions are
Phase 5 above.
