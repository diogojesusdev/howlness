# OpenSpec in howlness — design

Status: **draft** (2026-12-08) · companion: [OPENSPEC-PLAN.md](OPENSPEC-PLAN.md) (phased implementation plan)

Bring the legacy tool's OpenSpec workspace into howlness, so that **any repo or folder that is an OpenSpec store
lights up OpenSpec features automatically**. Removing the workspace from the legacy tool is future work and is not
part of this design; the design only has to make that removal possible.

---

## 1. Decision needed first

[PLAN.md](PLAN.md) §1 lists "OpenSpec/PBI workflows" as a 1.0 non-goal and §11.9 says "no Automations/OpenSpec
coupling (by design)". This design keeps to the *spirit* of that rule — OpenSpec is an isolated feature module
that the core never imports — but it does reverse the non-goal. Before Phase 1 lands:

- move "OpenSpec workflows" from the non-goals to a post-1.0 (or 1.x) milestone in PLAN.md;
- reword §11.9 to "OpenSpec lives in `features/openspec`; core code never depends on it".

Jira and Figma stay non-goals. Everything in this design works without them.

---

## 2. What exists today

### 2.1 The legacy tool (source of the port)

The OpenSpec workspace is roughly 5–6k LOC of OpenSpec-specific code, spread over:

| Area | Files | Portable? |
|---|---|---|
| Artifact/task/review parsing | `src/openspec.js` (`parseTasks`, `parseTaskItems`, `parseReview`, `summarize`) | **Yes, verbatim** (pure) |
| Delta specs vs main specs | `src/specDelta.js` (`parseRequirements`, `deltaChanges`) | **Yes, verbatim** (pure) |
| Artifact files (list/read/write with etag) | `src/artifacts.js` | Yes, adapted to scope paths |
| Stage model, gates, prompts | `public/js/openspecStages.js` (`STAGES`, `STEPS`, `reviewGate`, `actionEnabled`, `nextAction`, `composeStagePrompt`, `resolveStageSkill`, …) | **Mostly** (pure; drop PBI/Jira variables) |
| OpenSpec CLI status/update | `src/openspecCli.js` | Yes, on `exec.ts` |
| Workspace Master prompt and tools | `src/copilot/Workspace Master.js`, `askServer.js` (`run_stage`) | Prompt yes; tools re-implemented as PI custom tools |
| Session ↔ PBI/stage tagging | `src/copilot/workspaceSessions.js` | Re-modelled on `SessionRecord` |
| PR-based change discovery | `src/openspec.js` (`findChange`, `OpenSpecDetector`) | **No** — replaced by on-disk detection |
| Jira auto-propose | `src/openspecAuto.js`, `core.js` | **No** (Jira is a non-goal) |
| UI | `OpenSpecWorkspace.js`, `StageProgress.js`, `ArtifactsPane.js`, `DeltaDiff.js`, `TaskChecklist.js`, … (React + htm) | **No** — rewritten in Svelte 5 |

### 2.2 howlness (target)

Everything the feature needs already has a seam:

| Need | Existing seam |
|---|---|
| Know which folder a scope is | `Scope.path` (`packages/protocol`, `scopes.ts`) |
| Expose per-scope capabilities conditionally | `ToolHost.openspec` bridge set from `sessions.ts` `#toolHostContributors` |
| Agent tools | `createCustomTools(host)` in `pi/tools.ts` |
| Per-session system prompt | `appendSystemPrompt` in `sessions.ts` `#open` |
| Start/message/rename/archive sessions | `SessionBridge` + `start_session`, `message_session`, … tools |
| Workspace Master | `Workspace Master` preset + session kind `Workspace Master` |
| Sub-agents | `task` tool / `spawnSubagent`; `developer` and `code-reviewer` presets |
| Skills from the store | `skills.ts` already reads `.github/skills`, `.claude/skills`, `.agents/skills` — the folders `openspec init` writes |
| Run a CLI | `exec.ts` (shell-free spawn with timeout) |
| Files | `GET/PUT /api/scopes/:id/file`, `files.ts` |
| Live UI updates | WebSocket `EventHub` (`ws.ts`) |
| UI hosts | `ScopePage.svelte` tabs, `Markdown.svelte`, `Artifacts.svelte`, `rich/RichDiff.svelte`, `rich/RichTasks.svelte` |

### 2.3 OpenSpec itself (CLI 2.3.0, checked on this machine)

- A project is an OpenSpec root when it has `openspec/` (with `config.yaml`, `changes/`, `specs/`).
- A **store** — a standalone planning repo — additionally has `.openspec-store/store.yaml` (`version`, `id`).
- `openspec/config.yaml` names the workflow **schema**; custom schemas live in `openspec/schemas/<name>/schema.yaml`
  and declare the artifacts (`id`, `generates`, order). The legacy tool's hard-coded artifact list
  (`clarify, proposal, design, test-plan, tasks, review, verify`) is one such schema (`tdd-workflow`).
- Machine-readable commands: `list --json [--specs|--all]`, `status --all --json`, `show <item> --json`,
  `validate [--all] --json`, `archive <change> --json -y`, `doctor --json`, `context --json`,
  `version --json --check`, `update`.
- The CLI resolves the root as "nearest" ancestor, or by `--store <id>` for registered stores.
- `openspec archive` notes that the CLI spec merge is in maintenance mode; the archive **skill** is preferred for agents.

---

## 3. The model change: PBI-centric → folder-centric

The legacy tool's workspace is keyed by a **Jira PBI**. A change is found by scanning the PBI's **pull requests** for files
under `openspec/changes/<pbi>/`. The specs live in a separate `*-specs` repo, and the code lives in per-PBI
worktrees of the code repos.

howlness is keyed by **scope** (a folder or repo). The new model:

| The legacy tool concept | howlness concept |
|---|---|
| PBI (Jira key) | **Change** (`openspec/changes/<id>/`); an issue key is optional metadata read from `clarify.md`/`proposal.md` |
| Specs repo found by name `*-specs` | **Scope whose folder is an OpenSpec root** (detected, no naming rule) |
| Change found via PR file lists | Change found **on disk** (`openspec/changes/*`, `archive/*`) |
| PBI workspace page | **OpenSpec tab** of the scope, with a change detail view |
| Copilot CLI session tagged with PBI + stage | howlness **session tagged with `{ change, stage }`** |
| `run_stage` on the ask server | **`openspec_run_stage`** PI custom tool |
| `legacy-workstation:developer` / `code-reviewer` agents | Builtin **`developer`** / **`code-reviewer`** presets (already ported) |
| Copilot model picks (Opus/Sonnet) per stage | **Per-stage preset/model/thinking** defaults in settings |
| Jira auto-propose | **"New change"** button (and Workspace Master), user-written description |

PR discovery stays available as an optional enrichment (Phase 4): a change's branch → PR chip, using the existing
`hosts.prFor`.

---

## 4. Architecture

```mermaid
flowchart LR
  subgraph Desktop[Desktop UI - Svelte 5]
    Tab[OpenSpec tab]
    Detail[Change detail]
    Rail[Scope rail chips]
  end
  subgraph Engine[Engine - Node]
    Routes[features/openspec/routes.ts]
    Detect[detect.ts + watch]
    Parse[parse.ts / delta.ts / schema.ts]
    Cli[cli.ts - openspec CLI]
    Stages[stages.ts - gates and prompts]
    State[state.ts - data dir JSON]
    Tools[tools.ts - PI custom tools]
    Sessions[sessions.ts core]
  end
  FS[(scope folder: openspec/)]
  Tab -- HTTP --> Routes
  Routes --> Detect & Parse & Cli & Stages & State
  Detect --> FS
  Parse --> FS
  Cli --> FS
  Stages -- create session --> Sessions
  Sessions -- ToolHost.openspec --> Tools
  Detect -- WS openspec.changed --> Tab
```

### 4.1 Module layout

All OpenSpec code lives in two folders, matching PLAN.md §8 "drop a module". Core files only gain small, generic
hooks (a route registration call, an optional `ToolHost.openspec`, an optional `SessionRecord.openspec`, one tab).

```
apps/engine/src/features/openspec/
  index.ts        register(router, deps): routes, watcher, ToolHost extension
  detect.ts       findRoot(scopePath) → OpenSpecInfo | null; per-scope cache; fs.watch → debounced event
  schema.ts       read config.yaml + schema.yaml → ordered artifact ids (fallback: built-in default schema)
  parse.ts        port of src/openspec.js (tasks, task items, review verdict, summarize) — schema-aware
  delta.ts        port of src/specDelta.js (verbatim)
  changes.ts      list changes/specs from disk; change detail; artifact read/write with etag
  cli.ts          locate + run the openspec CLI (Windows .cmd/.exe aware); version/status/validate/archive/doctor
  stages.ts       port of openspecStages.js: STAGES, STEPS, gates, next action, prompt composition, skill resolution
  state.ts        <dataDir>/openspec/<scopeId>.json: stage skills/prompts/preset overrides, review override, last runs
  runner.ts       start a stage: compose prompt, choose preset/model/skill, create the tagged session
  tools.ts        openspec_status, openspec_run_stage (Phase 3)
  prompt.ts       OPENSPEC_GUIDANCE appended to tagged sessions; Workspace Master instruction
apps/engine/test/openspec/…   ported the legacy tool tests + fixture store

apps/desktop/src/lib/openspec/
  openspec.svelte.ts   client state for the active scope (changes, selected change, WS refresh)
  OpenSpecTab.svelte   list + detail split
  ChangeList.svelte    active / archived changes, specs
  ChangeDetail.svelte  header, step rail, artifact tabs, sessions
  ChangeProgress.svelte Propose · Apply · Archive step rail (state, cost, ⋯ menu per step), Next (was StageBar.svelte until 4.16)
  StepMenu.svelte      the ⋯ menu of a step
  TaskChecklist.svelte tasks.md items, read-only
  DeltaDiff.svelte     ADDED/MODIFIED/REMOVED/RENAMED requirements vs main spec
  SpecBrowser.svelte   capabilities and requirements
  ValidationPanel.svelte
```

**The engine computes; the UI renders.** Gates, the next action, enabled flags and wait texts are computed in
`stages.ts` and sent as data (`StageAction[]`). This avoids sharing runtime code through `packages/protocol`, which
stays types-only.

### 4.2 Detection

`detect.ts` runs on scope list/refresh and when a scope is added:

1. Is there `<scope.path>/openspec/` with at least one of `config.yaml`, `changes/`, `specs/`? → OpenSpec root.
2. If `.openspec-store/store.yaml` exists → read `id` (`storeId`); the scope is a **store**.
3. Read `schema` from `openspec/config.yaml`.
4. In the background, check the CLI once per engine (`openspec --version`), then cache it.

The result is attached to the scope as data, so the UI decides on the tab without another round trip:

```ts
// packages/protocol
export interface OpenSpecInfo {
  root: string;              // absolute path of the folder that holds openspec/
  storeId: string | null;    // from .openspec-store/store.yaml
  schema: string | null;     // from openspec/config.yaml
  activeChanges: number;
  cli: { found: boolean; version: string | null } | null;  // null until probed
}
export interface Scope { /* … */ openspec?: OpenSpecInfo | null }
```

**Scope of detection in v1:** only the scope root (that is how the CLI and the legacy tool work). A monorepo with
`openspec/` in a subfolder is out of scope until there is a real case. For repo scopes, detection runs on the app
clone; worktree sessions see the same files on their branch.

**Live updates:** one recursive `fs.watch` per detected root on `openspec/`, debounced (~300 ms), publishes
`{ type: 'openspec.changed', scopeId }`. The UI refetches the list and the open change. Watchers are dropped when a
scope is removed or no longer an OpenSpec root. If `fs.watch` fails (network drives), fall back to 10 s polling.
*As built (Phase 1):* the fallback polls in the engine (a fingerprint of names, sizes and mtimes under `openspec/`),
not only while the tab is visible: the engine does not know what the UI shows, and the rail badge needs the count.

*As built (Phase 1), core hooks:* `ScopeStore.use({ decorate(scope), removed(id) })` — `list()`/`get()`/`add()`/
`rename()` return decorated copies (never persisted; internal mutation uses the raw record); the feature fills
`scope.openspec` and drops watchers on removal. `registerOpenSpec(server, { scopes, hub, settings })` is the one call
in `main.ts`. `ExecOptions.windowsVerbatimArguments` was added to `exec.ts` so `cli.ts` can run a `.cmd` shim as
`cmd.exe /d /s /c "<line>"` (Node would otherwise re-quote the line). The UI gets a generic `store.onEvent(listener)`
and `store.apply` copies `event.openspec` onto the scope. The CLI path setting is `settings.openspec.cliPath`;
`HOWLNESS_OPENSPEC_CLI` (a path, or `none`) overrides it for tests.

*Phase 0 spike (Windows 11, Node 22):* recursive `fs.watch` on `openspec/` reported create, modify, the archive
rename (old and new paths) and delete. Each operation arrived as a burst of 3–6 events within ~15 ms, so a 300 ms
debounce coalesces them. Network drives were not tested.

*Phase 2 fix:* Windows also reports a folder's metadata change when the folder is merely *listed* (reading a change
updates `changes/<id>`, `specs`, …), which made every read look like a change and could blur the change id of a
real event. The watcher now ignores events on folders it already knew; a new folder (a new change) and a folder
that went away (archived) still count.

*Phase 0 CLI capture:* `apps/engine/test/fixtures/openspec/cli-2.3/` holds the JSON of `list`, `list --specs`,
`status --all`, `validate --all`, `validate <change>`, `show <change>`, `doctor` and `version` from CLI 2.3.0 run
against the `tdd-store` fixture (machine paths replaced by `<ROOT>`/`<INSTALL>`). `status` needs a writable `TEMP`
(it writes built-in schemas to a temp dir); `cli.ts` must surface that error rather than show an empty status.

### 4.3 Reading changes: files first, CLI second

The parsers are fast, offline and already tested in the legacy tool, so **the files are the source of truth for the UI**:

- `changes/` (excluding `archive/`) → active changes; `changes/archive/YYYY-MM-DD-<id>/` → archived.
- Per change: present artifacts (from the schema's `generates` list), `tasks.md` items, `review.md` verdict,
  delta specs under `specs/**/spec.md` paired with `openspec/specs/<capability>/spec.md`.
- Title: the first `#` heading of `proposal.md` (fallback: the change id).

**Schema-aware progress.** The legacy tool's `summarize` hard-codes the artifact order. `schema.ts` reads the artifact
order from `schema.yaml`. A built-in fallback covers the default OpenSpec schema (`proposal`, `specs`, `design`,
`tasks`). The **step bar stays Propose → Apply → Archive**: every artifact before `tasks` is Propose; `tasks`,
`verify` and ticked tasks are Apply; archived is Archive. The review gate (§4.5) only applies when the schema has a
`review` artifact.

**The CLI adds what parsing cannot:**

| UI action | CLI | Notes |
|---|---|---|
| Validate change / all | `openspec validate <id> --json` / `--all --json` | Results in a panel; errors link to files |
| Status cross-check | `openspec status --all --json` | Optional; used when present to confirm artifact completion |
| Archive (quick) | `openspec archive <id> --json -y` | Offered next to the agent "Archive" stage; the skill stays the default |
| Health | `openspec doctor --json`, `version --json --check` | In the tab header menu |
| Store skill update | `npx --yes @fission-ai/openspec@<v> update` | Phase 4 (port of `openspecCli.js`) |

When the CLI is missing, everything read-only still works; the CLI-only actions show "Install the OpenSpec CLI"
with the command.

**Windows:** `exec.ts` spawns without a shell, so a `.cmd` npm shim fails. `cli.ts` resolves the binary once
(`where openspec`, or the `openspec.cliPath` setting). It runs `.exe` directly and `.cmd`/`.bat` through
`cmd.exe /d /s /c`, with arguments quoted by us and never taken from user text.

### 4.4 Sessions tagged with a change

```ts
// SessionRecord / SessionSummary (optional, generic)
openspec?: { change: string; stage: string | null } | null;
```

- Set when a session is started from a stage action, from "Ask about this change", or by `openspec_run_stage`.
- The rail shows a small `stage` chip, and the change detail lists its sessions grouped by stage (newest first, as
  `latestStageSessions`).
- **Stage activity** (`stageRuns`, `stepActivity`) comes from these tags + `SessionState` (`running`, `needs`).
- **Prompt context:** a tagged session gets `OPENSPEC_GUIDANCE` appended to its system prompt. The guidance covers
  where the change folder is, not renaming it, keeping the `VERDICT:` line true, and the schema name. Untagged
  sessions in a store get a one-line note that this is an OpenSpec store and the `openspec` skill exists.

*As built (Phase 2), core hooks:* `SessionRecord.openspec` / `SessionSummary.openspec` (`OpenSpecSessionTag`) are
set through `SessionHost.create({ openspec })` and persisted in the sessions index; summaries only carry the field
when it is set. Prompt text comes from `SessionHost.addPromptContributor(fn)` (a method, not a constructor option:
the host is built before `registerOpenSpec` runs; it returns an unregister function). **Both backends are
supported:** PI sessions get the contributed text in `appendSystemPrompt` when they open; Copilot CLI sessions have
no system prompt over ACP, so it is sent before their first turn, after the preset prompt, exactly like
`systemPromptAppend` already was (`copilotGreeted`). This is checked by `test/openspec/session-hooks.test.ts` with a
fake Copilot session, and for PI by the integration test. One more generic hook beyond the plan's list:
`EventHub.subscribe(listener)` (in-process listeners), which the feature uses to re-publish `openspec.changed` when a
tagged session starts, stops, asks or is archived (2.9). The rail's session row shows the stage chip
(`ScopeRail.svelte`, task 2.13).

### 4.5 Stages

Ported from `openspecStages.js`, with the PBI/Jira/legacy-specific parts removed:

| Step | Run actions | Extras | Port notes |
|---|---|---|---|
| Propose | **Propose**, **Review** | Open PR | Propose asks clarifying questions via `ask_user` (or `grill-me` if installed); Review always in a fresh session |
| Apply | **Apply**, **Update change**, E2E Validation, Code review, Code quality | — | Apply runs on the default preset and delegates code to the `developer` preset via `task`; E2E Validation and Code review use `code-reviewer` |
| Archive | **Sync**, **Archive** | Validate (CLI) | Archive refuses while any other stage session of the change is running (`actionClashes`) |

Kept as pure, unit-tested functions: `reviewGate`, `actionEnabled`, `actionClashes`, `actionRevisitable`,
`nextAction`, `actionWaitText`, `coordinationGate`, `stageFollowUp`, `composeStagePrompt`,
`composeFollowUpPrompt`, `resolveStageSkill`.

**Stage templates are data.** Each stage is `{ name, step, words, own, preset?, task, context }`. Users can edit
the prompt template and the skill per stage per scope (the legacy tool's `StagePrompts`), and **add custom stages** in
settings. The legacy tool's SonarQube and Local env stages become importable custom stages instead of built-ins. They encode
one team's setup (a local SonarQube container, Java/Angular conventions), which does not belong in a general harness.

**Template variables** (`{change}`, `{change title}`, `{tasks left}`, `{skill}`, `{branch}`, `{target repos}`,
`{store}`) replace the legacy tool's `{pbi}`, `{pbi title}`, `{pr repos}`, `{code repos}`, `{review folder}`, `{env folder}`.

**Skill resolution** uses `listSkills(scope.path)`. The order is: the saved choice, a name containing the stage
word (OpenSpec ones first), then OpenSpec's own name (`openspec-propose`, `openspec-apply-change`, …).
`source === 'project'` maps to howlness's `origin: 'project'`.

**Model/preset defaults per stage** are settings, not hard-coded model ids. The legacy tool's rule was "strongest model, high
effort, long context for Propose, Review and Code review". It becomes `openspec.stageDefaults`:
`{ strong: { model, thinking }, normal: { model, thinking } }`. The strong tier is used for those three stages.

*As built (Phase 2):*
- `stages.ts` keeps the legacy tool's fine-grained step for the rules (`changeStep`: -1 nothing, 0 clarify, 1 proposal, 2 design,
  3 tasks, 4 tasks done or verify, 5 archived), computed from the files and the schema: the "design" point is
  `design` when the schema has one, else the last artifact before the review/tasks. Schema differences: the review
  gate only exists when the schema has `review`; Archive waits for `verify.md` when the schema has `verify`, else for
  every task ticked; Next only sends Apply back to "Verify the change" when the schema has `verify`.
- Built-in stages: Propose, Review, Apply, Update change, E2E Validation, Code review, Code quality, Sync, Archive; Open PR is
  defined with `hidden: true` (not listed, refused by the engine) until Phase 4. `{target repos}` falls back to
  "the repos picked for this change (its Code row; ask me when one is missing)" since the repo setup became
  explicit (4.11).
- Defaults: `strong = { model: null, thinking: 'high' }`, `normal = { model: null, thinking: 'medium' }`; a null
  model means "the session default". A tier model the current backend does not know falls back to that backend's
  default (the existing `create()` behaviour), so OpenRouter and Copilot ids can both be set without breaking the other.
- The skill is forced on the session (`skills: [resolved]`), so the prompt's first line says "Work on change …"
  rather than naming the skill twice (the legacy tool's `picked`).
- `ChangeDetail` is the file layer (`ChangeFiles`, from `changes.ts`) plus the stage layer added by `runner.ts`
  (`actions`, `next`, `sessions`, `activity`, `reviewGate`, `reviewOverride`). A session with an open question
  counts as `needs` for the activity dots and buttons.
- UI: **Next** starts its stage at once (one click), unless the stage would repeat work; then, like every stage
  button, it opens the start dialog, which shows the follow-up reason and offers the full prompt instead. The
  dialog uses plain selects over `store.presets`/`store.models` rather than `Pickers.svelte`, because the pickers
  write the active session's settings. "New change" creates `openspec/changes/<id>/.openspec.yaml` (what
  `openspec new change` writes) so the change is listed at once, and removes it again when no session could start.
- The prompt re-tune with a real OpenRouter model (plan, Phase 2 tests) was not done: no key was available in the
  build environment. The templates are untested against real models.

### 4.6 Orchestration

howlness already ported the legacy tool's *Harness* Workspace Master (`Workspace Master` preset; `start_session`, `message_session`,
`rename_session`, `archive_sessions`, `list_sessions`, `link_sessions`). The OpenSpec Workspace Master adds:

- **`openspec_status`** (read-only): a digest of one change or all changes. It covers step, label, tasks done/total,
  review verdict and gate, stage sessions with state, and the next action. It replaces the legacy tool's `state.md`.
- **`openspec_run_stage`** `{ change, stage, notes }`: refuses with `coordinationGate` text, creates the tagged
  session with `launchedBy`, one per turn.
- **Per-change Workspace Master:** a button in the change detail starts an `Workspace Master` session tagged
  `{ change, stage: null }`. Its prompt is the legacy tool's `workspaceMasterInstruction`, adapted to the howlness tool names.

The tools are exposed through an optional `ToolHost.openspec` bridge. It is set only when the session's scope is
an OpenSpec root. Presets can list the tools by name, so the names are
added to `CUSTOM_TOOLS` in `agents.ts`.

*As built (Phase 3):*
- **Core hooks.** `SessionHost.addToolHostContributor(fn)` with
  `ToolHostContributor = ({ record, scope }) => ToolHostExtensions | null` (`ToolHostExtensions = { openspec?:
  OpenSpecBridge }`, in `pi/tools.ts`; `ToolHost extends ToolHostExtensions`). It runs when a session opens and is
  spread into `#toolHost`; it returns an unregister function like `addPromptContributor`. `OpenSpecBridge` is
  `{ change, stages, status({ change? }), runStage({ change?, stage, notes? }) }`: both methods return the
  tool-result text, so a refusal reaches the agent as text, never as a thrown error. **Two core edits beyond the
  plan's list:** both tool names joined `INTERNAL_TOOLS` in `policy.ts` (otherwise every call waits on an approval
  card, like `start_session` would), and the mock provider (`pi/mock.ts`) learned a generic
  `[call <tool> <json args>]` trigger so integration tests can script any tool call.
- **Every session in an OpenSpec root gets the tools**, not only Workspace Masters: a stage session may read the state,
  and the gates make starting a stage safe from anywhere. Without `change` they default to the session's tag;
  `openspec_status` with `"*"` (or untagged) lists every active change.
- **Gate.** `openspec_run_stage` calls `StageRunner.start(..., { coordinated: true, launchedBy })`, which uses
  `coordinationGate` (Update change may follow the design, which the button does not allow) plus the same clash rule
  as the buttons; the 409 text comes back as `Not started: …`. One stage per turn is tracked from the hub's
  `run.start`/`run.end` (a `TurnTracker`), claimed before the start is awaited because PI runs the tool calls of
  one message in parallel (a refused call frees the turn again); the legacy tool's "3 sessions per coordination" limit does not
  apply (ADR-0055): one per turn already makes the Workspace Master report between stages. The session is identified by its
  stage, change and session ID, not an individual title.
- **Digest** (`digest.ts`): computed on each call (no `state.md`): step and label, tasks, review line and gate,
  "Apply anyway", artifacts present, Next, stages running / startable / waiting with reasons, the code checks with
  fresh/out-of-date times, open tasks, and the change's sessions (stage, name, state, "this is you", "started by
  you"). Capped at 6.5 kB by listing fewer sessions, as the legacy tool did. The legacy tool's decisions/corrections lines wait for 4.5.
- **Per-change Workspace Master:** `POST /changes/:change/workspace-master` returns `{ session, created }`, reusing the
  change's Change Master (it is never deleted or archived; ADR-0023), else creating an idle `Workspace Master`-preset session
  tagged `{ change, stage: null }` (an optional `prompt` starts it). Its instruction (`workspaceMasterInstruction` in
  `prompt.ts`) comes through the prompt contributor; the generic `<session_state>` digest of the Harness
  Workspace Master still precedes each of its turns. It is left out of step activity (it thinks about the change; it
  does not work on a step). An archived change can have a Change Master too (ADR-0024): reconcile creates an empty one
  for each archived change that still has sessions in the scope (never for one with no sessions), the rail shows its
  card, and its stages stay closed and its suggestions and instruction stay read-only.
- **Child-finished messages (3.5).** howlness had none: the Harness Workspace Master only saw the roster on its next
  turn. The feature now listens to `run.end` and, when the session is tagged and was started by the change's
  Workspace Master (`launchedBy`) or its last turn was asked by a Workspace Master (`from: 'workspace-master'`), sends the
  Workspace Master `howlness: The <stage> session "<stage> · <change>" (<id>) of change <c> finished its turn | waits for the
  user's answer | failed: …`, the child's last message quoted, and the change digest, as a message `from: 'app'`
  (queued if the Workspace Master is mid-turn). Who asked for a turn is read at `run.start` and the child's state at
  `run.end`, both synchronously, because a queued message starts the next turn right after `run.end`; only the
  final text is read 150 ms later, cut at the next user message. Untagged children of the Harness Workspace Master are
  unchanged.
  *Since 5.9:* the report moved to the core (`apps/engine/src/coordination.ts`, `CoordinatorReports`) so every
  Workspace Master gets it, tagged child or not: a Workspace Master hears every turn of a session it launched and the one
  turn it asked for with `message_session` (tracked exactly, not inferred from `from: 'workspace-master'`). The feature
  only adds its part through `SessionHost.addReportContributor` (`reportContribution` in `tools.ts`: "The
  <stage> session", "of change <c>" and the digest), so the text above is unchanged. Core edit beyond §4.1's list:
  that one hook, plus `openspec_run_stage` counting towards the per-request cap of `pi/tools.ts`.
- **Copilot CLI backend gap.** howlness's custom tools (`start_session`, `ask_user`, `openspec_*`, …) are PI tools;
  the Copilot CLI backend only gets MCP servers from `mcp.json` and no howlness tool server exists yet. So on that
  backend the Workspace Master cannot call the tools: the contributor still adds the instruction (before the first
  turn), in a variant that says so and points the user at the panel. Exposing howlness's tools to Copilot sessions
  as an MCP server is future work, not OpenSpec-specific.

### 4.7 Persistence

| Data | Where |
|---|---|
| Change files, specs, tasks, reviews | The scope folder (git), never copied |
| Session ↔ change/stage tag | `SessionRecord.openspec` (sessions index) |
| Per-scope settings: review overrides, check order, this workspace's stage model choices, change repos, related PRs | `<dataDir>/openspec/<scopeId>.json` |
| Global settings: CLI path, stage defaults, stage prompt templates and skills, custom stages, optional-stage switches | `settings.json` → `openspec` key |
| Last run per stage (for "ran"/"stale" chips) | Derived from tagged sessions (`updatedAt` when they went idle); not stored |

**Settings → OpenSpec (December 2026).** The app-wide OpenSpec configuration is the `settings.openspec` object:
`templates` (edited prompts by stage), `skills`, `customStages`, `shippedStages`, `stageSettings` and the older
`stageDefaults`. `OpenSpecScopeSettings` no longer holds prompts, skills or custom stages; its old copies are moved
into the app-wide maps once at startup (the most recently written scope file wins a conflict). Settings → OpenSpec has
the new **Validate** card (one OpenSpec workspace at a time) and **Stages** (every stage's persona, model, effort and
context in one row, with the built-in and shipped stage prompts under it, optional-stage switches and custom stages,
with no per-folder or per-library split). The workspace's
OpenSpec artifacts tab has no Validate / Settings / Memory tools any more; the workspace's own Memories tab is
unchanged. `GET/PUT /api/openspec/config` carries this app-wide configuration; `GET/PUT /scopes/:id/openspec/settings`
now only carries the workspace's `stageSettings` and `checkOrder` (stored, unused since ADR-0090).

### 4.8 API

All routes are under `/api/scopes/:id/openspec`, return 404 when the scope is not an OpenSpec root, and are
registered by `features/openspec/index.ts`.

| Method | Path | Purpose |
|---|---|---|
| GET | `/` | `OpenSpecInfo` + change list (`ChangeSummary[]`) + specs list |
| GET | `/changes/:change` | `ChangeDetail`: artifacts, tasks, review, deltas, stage actions, sessions |
| GET | `/changes/:change/delta?path=` | Delta changes for one delta spec |
| PUT | `/file` | Write an artifact (`{ path, text, etag }`; 409 on etag mismatch) |
| POST | `/changes/:change/tasks/:line` | Tick/untick one task line (etag-guarded) |
| POST | `/changes/:change/stages/:stage` | Start a stage session (`{ notes?, presetId?, model?, followUp? }`) |
| POST | `/changes` | New change: starts Propose with `{ description, id? }` |
| POST | `/validate` | `{ change? }` → `ValidationReport` |
| POST | `/doctor` | `openspec doctor --json` → `OpenSpecDoctorReport` (added in Phase 1 for the Health button) |
| POST | `/changes/:change/archive` | Quick CLI archive |
| GET/PUT | `/settings` | Per-scope stage settings and check order (`stageSettings`, `checkOrder`; the order is unused since ADR-0090) |
| GET | `/specs/:capability` | A main spec with parsed requirements |

WS event: `{ type: 'openspec.changed', scopeId, change?: string | null, openspec: OpenSpecInfo | null }` (the info
lets the rail badge and tab count update without a state refetch).

*As built (Phase 1):* `ChangeDetail` carries the change's text files (`documents`, each with its etag) so the
artifact tabs need no extra request; an archived change is addressed by its folder name (`2026-11-30-<id>`) or by its
change name without the date (`<id>`, the name sessions carry, ADR-0024).

*As built (Phase 2):* `POST /changes/:change/stages/:stage/preview` (same body as the start route) returns a
`StagePreview` (composed prompt, follow-up reason, skill and how it was matched, preset, model, effort, tier, and
whether the engine would start it) for the start dialog. Start returns `{ session }`; a clash or a closed gate is a
409 with the reason, a hidden or unknown stage a 404. `POST /changes` returns `{ change, session }`.
`POST /changes/:change/tasks/:line` takes `{ done, etag }` and returns `TaskTickResult`. `review-override` takes
`{ on }`. `GET/PUT /settings` carries the per-scope choices plus the global `stageDefaults`, the stage list with
default templates, the template variables and the skills that can run a stage. Quick CLI archive stays Phase 4 (4.9).

### 4.9 UI

> **Superseded (December 2026):** the OpenSpec tab was folded into the Sessions tab's side panel. The panel has a
> change picker (archived changes included) and Change, Code, Sessions and Store tabs; Store holds the specs,
> validation, settings and memory. `OpenSpecTab`, `ChangeList` and `ChangeDetail` are gone. The rest of this section
> describes the original two-place design.
>
> **Superseded again (10 December 2026, user-directed: 1:1 with the legacy tool 53c35e9):** the tabbed panel became
> The legacy tool's **Change progress** column (`ChangeProgressColumn.svelte`), always visible between the session rail and the
> chat, with no sub-tabs. Later the same day it was renamed **OpenSpec progress** and moved to the right of the chat. Top to bottom, as the legacy tool's: change picker and title with cost, the step rail (each step with
> a 💬 bubble on Propose only, when the change's Clarify artifact has complete Q&A pairs; it opens `QuestionLog`
> in place of the chat), Next, the
> **Code** row (repos with VS Code/folder buttons, Prepare and add/remove of the change's picks, local and feature env, code reviews, PR comments),
> the **Checks** row (tick-to-run bubbles with ○/✓/↻ badges, Tick outdated, Start N sessions, parallel or one by
> one), a folded **Files** row of chips, and the Tasks bar (opens tasks.md). What belongs to the whole store moved
> to page tabs: **OpenSpec artifacts** (specs, validation, settings, memory) and **Retro** (the change's questions,
> decisions and corrections). The scope header carries an `OpenSpec · <step> x/y` tag and the store version.
> `OpenSpecPanel`, `ChangeSessions` and `WorkspaceMasterButton` are gone (the rail groups sessions by change and has
> the Workspace Master card).
>
> **Change selector moved to the rail (12 December 2026, user-directed):** the column lost its change dropdown and its
> **+ New change** button (and `NewChangeDialog`). The folder's card in the Workspaces rail has a **Change** row
> (`ChangePicker.svelte`, helpers in `changePick.ts`): open changes, then archived ones, then a pinned **+ New change…**
> that opens the Workspace Master with "Create a new OpenSpec change: " in its composer. The rail shows only the
> picked change's group (plus any group that needs the user, and "Other"); the other changes' sessions keep running.
> The Workspace Master card is one compact row. Changes are created by talking to the Workspace Master: the engine tool
> `openspec_new_change` (`features/openspec/tools.ts`, `StageRunner.createChange`) creates the folder (id
> `<jira-key>-<slug>` when the Workspace Master passes a key it looked up, else a slug of the description, with a numeric
> suffix when taken) and the change's Workspace Master, starts no stage, and the rail then shows the new change. The route
> `POST /changes` is unchanged. Not built yet: a per-change branch and worktree in the store repo, "Start Propose now",
> "Move to a branch" and cleanup after Archive.
>
> **Later (29 December 2026, ADR-0082):** the change dropdown is gone from the UI altogether (`ChangePicker.svelte` was
> deleted); the branch picker switches the active change, which is the one open change on the chosen branch, and
> archived changes are no longer offered.
> **Tidied (10 December 2026, user-directed):** the Code row is grouped **per repo** (`ChangeRepos`, with
> `EnvLines` and `PrLine`; the state lives in `codeState.svelte.ts`, the matching in `repoGroups.ts`): under each
> repo its local and feature env services and the links that start from them, then one compact line about its pull
> request, shown only when it has open review comments, failing checks or a change request (Triage there; details stay
> in Source control). The env-wide buttons are one toolbar (`EnvBar`), followed by the services of no repo; since the
> same day it is its own **Env** section, drawn above the Code row and below Checks, with the Local / K8s env tabs
> under its toolbar (both buttons apply to both environments). Order: steps, Tasks bar, Next, Checks,
> Env, Code, Files. The Local /
> K8s env tabs and the **Code reviews** list are gone from the column (`LocalEnvSection`, `ChangeReviewsSection`).
> Each **Files** chip has a reviewed tick (the user's own, in localStorage, remembering the files' etags, so an edit
> after the tick shows ↻ "changed since review"); the overlay has the same toggle. The overlay is wider and taller, and
> `ArtifactDoc` is one surface for reading and editing: Markdown in a TipTap editor (`MarkdownSurface`), saved through
> `keepFormatting` so only the lines the user changed are rewritten; a reload under unsaved edits never replaces them.

The **OpenSpec tab** in `ScopePage.svelte` only appears when `scope.openspec` is set. It sits next to Sessions,
Source control, Artifacts and My Notes. Store scopes also show a small badge in the rail.

```
┌ Changes ─────────────┐┌ add-dark-mode · Design · ●Propose ─ ○Apply ─ ○Archive ─────────────┐
│ + New change         ││ [Next: Review the change and write the tasks]  Propose  Review …   │
│ ● add-dark-mode  2/9 ││ ─────────────────────────────────────────────────────────────────── │
│ ● fix-login      ✓   ││ proposal · design · specs Δ · tasks 2/9 · review ✓ · sessions (3)   │
│ ▸ Archived (12)      ││                                                                     │
│ Specs                ││   rendered markdown (edit toggle)  |  task checklist  |  delta diff │
│   auth · ui · api    ││                                                                     │
└──────────────────────┘└─────────────────────────────────────────────────────────────────────┘
```

- **Reuse first:** `Markdown.svelte` for artifacts, the `Artifacts.svelte` editor for edits, `RichDiff` styles for
  the delta view, `RichTasks` styles for the checklist, and the existing session list item for change sessions.
- Clicking a stage session opens it in the Sessions tab (`store.selectSession`). Starting a stage switches there.
- Disabled actions show the wait text as a tooltip (`actionWaitText`), and the review gate offers "Apply anyway"
  (stored override).

*As built (Phase 2), user-directed:* **the Sessions tab is the primary OpenSpec surface.** In an OpenSpec scope it
has an **OpenSpec side panel** beside the chat (`OpenSpecPanel.svelte`; always there, not only for tagged
sessions; collapsible to a thin strip and resizable, both remembered per scope). Top to bottom: a change picker
(active changes with label and task progress) and **New change**; `ChangeProgress` (step bar with live activity,
Next, every stage button with its wait text, Apply anyway); the review verdict line; artifact chips that open the
document in an overlay (`ArtifactOverlay`, reusing `ArtifactDoc`/`DeltaDiff`, editable) without leaving the tab; the
tickable task checklist; the change's sessions grouped by stage (`ChangeSessions`; a click selects the session in
the same tab). The selected change follows the active session's tag, else the last pick for the scope, else the
most recently edited active change. Starting a stage or a new change creates the session and selects it there.
The **OpenSpec tab stays** for full browsing (specs, validation, archived changes, settings, full documents); both
places share `ChangeProgress`, `ChangeSessions`, `TaskChecklist`, `ArtifactDoc` and `StageDialog`, and these take
the scope explicitly (the tab's client is not needed outside the tab).

Mount points for Phase 3: `ChangeProgress` takes `{ scopeId, change, detail?, compact?, after? }`: without `detail`
it loads and refreshes its own data (`ChangeWatch`), and `after(detail)` renders below it. `OpenSpecPanel` takes
`{ scopeId, extras? }` and passes `extras` to `after`, so the Checks strip goes there. The rail grouping by change
with Workspace Master cards, the Checks strip (stale/fresh) and the Workspace Master header are Phase 3. One more core edit
than the plan listed: `ScopePage.svelte` mounts the panel next to the chat when `scope.openspec` is set.

*As built (Phase 3), the Sessions tab in OpenSpec mode:*
- **Rail grouping (3.6)** goes through a generic hook, `lib/railGroups.ts`: `addRailGrouper((scope, sessions) =>
  RailGroup[] | null)`, where `RailGroup = { key, label, hint?, title?, state?, sessions, lead?, keepEmpty?, describe?,
  archived? }` and `lead` is a Svelte component rendered first in the group (`describe` and `archived`: 4.16). `ScopeRail.svelte` asks the groupers per scope (first
  non-null wins), renders collapsible group headers, and falls back to the flat list; it imports nothing from the
  feature. `main.ts` calls `registerOpenSpecRail()` once (`lib/openspec/rail.svelte.ts`). In an OpenSpec scope the
  groups are the active changes (newest first; up to five without sessions still show, so their Workspace Master card
  can start one), then changes that only have sessions (archived, "not active"), then **Other** for untagged
  sessions. Each header shows the change, its step label and task progress, and a running/needs dot; the
  Workspace Master card is the legacy tool's (4.16): "Whole change" and what it does ("Orchestrating… Code review"), or "Not started". The change list comes
  from the overview route, refreshed on `openspec.changed`.
- **Panel (3.7):** after `ChangeProgress` the panel shows the Checks strip (the Workspace Master button that sat here
  moved to the rail's card, 4.16); the OpenSpec tab's change detail keeps its Workspace Master button and gets the strip too.
- **Checks (3.8, `checks.ts`; ADR-0090).** A stage is a check when its definition has `check: true` (E2E Validation, Code review,
  Code quality, Code security today), so Phase 4 custom check stages join by setting the flag; `actionEnabled`/`actionWaitText` treat any check
  stage like the built-in ones. Every check is its own chip; the user picks any of them and **Run N checks** starts one
  **Checks** session (`checker` preset, tagged `{ change, stage: 'Checks', checks }`, titled "Checks · <change>") that calls
  the native `run_checks` tool once. `run_checks` runs the picked checks side by side as read-only sub-agents (at most
  `MAX_PARALLEL_CHECKS` = 3 at a time), each reporting its findings by severity, and the app writes one combined report,
  split by category, to `{review folder}/checks-<stamp>.md`. Every check only reports (Code quality included); fixes go
  through **Hand off to fix** (on the chat's check-run card and in the check reader), which gives the report to a persona
  session that judges each finding and fixes the relevant ones. The same tool and the bundled `code-checks` skill work
  outside OpenSpec, so any session can check a branch, a PR or uncommitted changes. E2E Validation validates the change
  end to end through the product's UI with the `ui_*` tools (the builtin `ui-check` skill unless the folder has its own
  e2e skill). The merged **Code Review** check (ADR-0086) is gone: `LEGACY_CHECK_NAMES` maps "Code Review" and
  "Code review & quality" (saved check orders, older sessions) to Code quality and Code review. `actionRunState(name, last, codeChanges)` is the legacy tool's: `never` / `fresh` / `stale`
  (with `changedAt` and the places that changed) with `CHANGE_SLACK_MS = 5000`. The "last run" is the newest
  *finished* session of the stage (not running, not waiting on the user), archived ones included: archiving a
  finished review does not undo it. It is timed by `SessionSummary.lastTurnEndedAt`, a generic field the core now
  sets when a turn ends (done, stopped or failed), because `updatedAt` also moves on a rename, an emoji or an
  archive, which would make an out-of-date check look fresh (older sessions fall back to `updatedAt`). "The code
  changed" (`readCodeChange(dir)`) is the newest of `git log -1` over
  `. :(exclude)openspec` (the last commit on the current branch that touched code) and the mtime of every file
  `git status --porcelain -z --untracked-files=all` lists outside `openspec/` (a deleted file counts by its
  folder's mtime). A folder that is not a git repo reports why and its checks never go stale. Routes:
  `GET /changes/:change/checks` → `ChecksReport { checks, order, code }`,
  `POST /changes/:change/checks { names, notes? }` → `ChecksRunResult { started, refused }` (`started` holds the one
  Checks session). A check counts as run from a settled `run_checks` record (its status, counts and the report it went into) or from a
  finished session of its own stage; a finished Checks session alone does not make a check fresh. `run_checks` returns
  the run id immediately, and the Checks session reads progress and the final report with `check_run_status`.
  A check that is already running refuses to start again (`actionClashes`, 409). The checks run side by side because
  none of them changes the code any more. `checkOrder` (through `PUT /settings`) is still stored but orders nothing.
  `GET /api/sessions/:id/check-runs/:runId/report` returns a run's combined report for the check-run card.
  The strip polls every 8 s while visible, because code can
  change without anything under `openspec/` moving. Phase 4.1 adds target repos as more `CodeChange` sources
  through `RunnerDeps.codeChanges`.
- **Chat header (3.9):** `ChatView` got a generic `head` snippet prop (rendered under the chips; the second extra
  core UI edit). In an OpenSpec scope `ScopePage` passes `SessionOpenSpec`: a Workspace Master shows "Orchestrating
  <change> · waiting for <stage sessions it started that run or wait for the user>" as links, plus other stages of
  the change that run; a stage session shows its change, stage and "started by the Workspace Master".
- **Verified** with Playwright against `dev:fake` and the e2e suite (browser only). The Tauri window was not checked:
  other howlness processes were running on this machine, and only one window may run at a time.


### 4.10 As built (Phase 4, items 4.4–4.9)

Coordinated by the OpenSpec port session while the user was away; the decisions below were taken without asking.
New code lives in new feature files (`custom.ts`, `summary.ts`, `log.ts`, `cost.ts`, `versions.ts`, `archive.ts`;
UI: `CustomStages`, `ChangeLogView`, `StoreVersion`, `QuickArchive`, `extras.css`); edits to shared files are
additive. Everything new shows in the **Sessions-tab panel** first (user-directed); the OpenSpec tab gets the same
pieces for deeper browsing (a `log` tab, the version tag, the custom-stage editor in Settings).

**4.4 Custom stages — the API Phase 5.4 builds on.**
- A custom stage is `CustomStage` (protocol): `{ name, step, words, own?, preset?, task, context?, check?, icon?, tier? }`.
  `validateCustomStage` / `parseCustomStages` (`custom.ts`) reject an empty name or task, names over 40 characters or
  outside `[A-Za-z0-9 ._+&-]`, built-in names (any case, hidden Open PR and `Summary` included), a step outside
  Propose/Apply/Archive (default Apply), bad skill words (default: the name's slug), and repeated names; at most 50.
- Two places: the **library** (`settings.openspec.customStages`, every folder) and the **folder**
  (`OpenSpecScopeSettings.customStages`); a folder stage replaces a library stage of the same name.
  `OpenSpecState.stages(scopeId)` = `mergeStages(library, folder, [SUMMARY_STAGE])`: built-ins, the Summary, library,
  folder. `toStageDef` makes a custom stage a `StageDef` with `custom: 'global' | 'scope'`, `kind: run` for a check
  else `extra`, `branch` for Propose/Apply stages and checks.
- **Threading instead of a registry.** `stages.ts` functions that look a stage up (`stageByName`, `visibleStages`,
  `stepOfAction`, `actionEnabled`, `actionWaitText`, `coordinationGate`, `stepOfStage`, `stepActivity`,
  `stageDefaults`, `stageInfos`, `stageView`) and `checks.ts` `checkStates` take an optional trailing `stages` list
  (default: the built-ins), so existing callers are unchanged. The runner, checks, routes and the openspec tools pass
  the folder's list. A per-scope registry was rejected: two folders may define different stages with one name.
- **Gates of a non-built-in stage** (`extraStageMinStep`): a check needs code (tasks.md, step ≥ 3); otherwise a
  Propose stage needs the proposal (≥ 1), an Apply stage tasks.md (≥ 3), an Archive stage every task done (≥ 4).
  Clashes are the built-in rule (one session per stage; Archive alone; one check at a time). Skills resolve as for built-ins (`words`,
  then `own`); the start dialog, follow-up prompt, per-folder template/skill overrides, Checks strip ordering and
  one-by-one runs all work on custom stages unchanged.
- `{env folder}` is a new template variable: `<dataDir>/openspec/env/<scopeId>/<change>`, created when a prompt
  mentions it (files that must stay out of the repos: Local env runbooks, SonarQube settings).
- Routes: `PUT /settings` takes `customStages` (folder) and `library`; `POST /stages/import { json, target }`
  (`target: 'scope' | 'library'`; an export `{ howlness: 'openspec-stages', version: 1, stages }`, a bare list or one
  stage); the settings payload adds `library` and `examples`. Export is client-side (Copy as JSON) because a
  download link is not reliable in WebView2.
- **Examples:** `EXAMPLE_STAGES` = the legacy tool's SonarQube (check, 📡) and Local env (🧪), generalised: `{code repos}`/
  `{pr repos}` → `{target repos}`, `{pbi}` dropped, the legacy tool's container/volume/token names → `sonarqube-howlness`,
  `howlness-sonarqube-data`, `howlness-{change}-…`, INT/DEV/PROD → "shared test or development resources" /
  "production", the legacy tool's remote services and ConfigMap links dropped from env.json (Phase 5.2 decides those). They are
  imported into the folder from Settings ("SonarQube example"), never active by default. **5.4** can ship them (and
  Code quality variants) by adding entries to the library or by passing more `extras` to `mergeStages`.

**4.5 Questions and decisions log, corrections (retro).**
- The progress column is separate from Retro: its Propose bubble counts only complete pairs in the Clarify artifact's
  `## Clarifying Q&A` section (`**Q1:**` / `**A1:**`, etc.). The pane and Markdown copy use that text, not session history.
- Questions are not copied: `buildChangeLog` (`log.ts`) reads the `ask_user` questions the core keeps per session
  (`SessionHost.chat(id).questions`, cached) of the change's tagged sessions. Unanswered questions are left out.
- `record_decision { decision, question?, reason?, change? }` and `record_correction { summary, fix, cause?,
  category?, noticed_by?, files?, change? }` are PI tools on the `OpenSpecBridge` (optional `recordDecision` /
  `recordCorrection`), for every session in an OpenSpec root, `INTERNAL_TOOLS` in `policy.ts` and `CUSTOM_TOOLS` in
  `agents.ts`. They write `<dataDir>/openspec/log/<scopeId>.json` (never the store) and publish `openspec.changed`.
- **Deviation from the legacy tool:** The legacy tool's `record_decision` required the `Q-…` ref shown in the answer message; howlness's
  answer text does not carry the ref and changing it would be a core edit. So `question` may be the ref, the
  question's text (exact, then substring), or omitted (the session's newest answered question); with no match the
  decision stands on its own (listed as its own row). The legacy tool's `noticed_by: copilot` became `agent` (`copilot` is still
  accepted). The legacy tool's `delegated` ("Copilot decided") has no howlness equivalent and was not ported.
- Grouping: by the step of the session's stage (custom stages included); a session of no stage (the Workspace Master)
  counts for the change's current step. `GET /changes/:change/log` → `ChangeLog` with per-step `markdown`
  (`questionsMarkdown`) and `correctionsMarkdown` (`CORRECTION_CATEGORY_LABELS`). The `openspec_status` digest and
  the Workspace Master's child reports now carry "Questions and decisions" and "Corrections" lines (deferred in Phase 3).

**4.6 Human summary.** A `Summary` stage (`summary.ts`, step Propose, extra, 📝, needs the proposal) runs the new
builtin skill `openspec-human-summary` (the legacy tool's, Figma removed; text in `builtin.ts`, since core cannot import the
feature). The action reads **Generate Human Summary** (`stageActionLabel` in the desktop's `stageStyle.ts`) and is
drawn with the app's `sparkles` icon instead of the emoji, while the stored stage name stays `Summary` for the tags,
saved skill/template choices and settings; opening it puts its prompt in the draft composer with the skill its preview
resolved pre-selected (the picker then shows what the session runs with, not `auto`, and the send passes it on).
**Deviation:** The legacy tool wrote it with a one-shot model call into its own state folder; howlness starts a normal tagged
session (so it is visible, steerable and costed) that writes `openspec/changes/<id>/summary.md`, next to the
artifacts and in git (reviewers see it in the PR). Staleness is the legacy tool's source hash: the prompt carries
`{summary sources}` (sha1 of the change's .md/.yaml files except the summary, plus the main specs its deltas change,
line endings ignored) and asks the agent to end the file with `<!-- sources: <hash> -->`; `ChangeDetail.humanSummary`
says `exists`/`stale` (a missing marker counts as stale). The panel shows a `summary` chip (amber "out of date").

**4.7 Cost per step.** `creditsByStep` on `costUsd` (`cost.ts`); a session counts for its stage's step, the
Workspace Master for `other`, and **subagents count for their tagged ancestor** (Apply's `developer` subagents are most of
the spend; the legacy tool's credits were per Copilot session). Archived sessions count. `ChangeDetail.cost`; the step bar shows
each step's cost and the panel title the total.

**4.8 Store/CLI versions** (`versions.ts`, port of `openspecCli.js`). `GET /versions` is local only: the CLI probe and
the store's skill version (`generatedBy`, else the recorded version while the skill fingerprint holds, else the
CLI's own `openspec init` reference hashes in a temp dir, else "2.2.0+" from the router skill), `behind` when older
than the CLI. Recorded versions live in `<dataDir>/openspec/store-versions.json`. The network is only used on
"Check for updates" (`POST /versions/check`: `openspec version --json --check` and `npm view … versions --json`).
Updates need `confirm: true` (409 otherwise) and an inline confirmation in the UI: `POST /versions/update-store
{ version }` runs `npx --yes @fission-ai/openspec@<v> update` in the folder; `POST /versions/update-cli` runs the
command the CLI names when it is one of `npm install -g @fission-ai/openspec@latest` / `openspec install`.
`OpenSpecCli` gained `exec(args)` and `run(bin, args)` (npm/npx through the same `.cmd`-safe command building). The
UI is one shared checker body (`VersionChecker`): two compact rows, CLI and Workspace, each with its version and its
own update where one is needed (the Workspace row keeps the full version `Select` for switching or downgrading); the
newest version and the check state show once in the header as one chip, and the explanations (where the folder's
version came from, that the skills update runs through npx) live in the rows' tooltips. When both the CLI and the
folder are behind and the CLI's update is one howlness can run, a primary `Update both to v<latest>` runs
`update-cli` and then `update-store` at latest (`VersionCheck.updateBoth`); a failed CLI update stops there and a
failed skills update still refreshes the rows to show the new CLI. It is the OpenSpec Validate tab's version section
(`OpenSpecVersionPanel`) and the Workspace settings version tag's popover (`StoreVersion`).

**4.9 Quick archive** (`archive.ts`): `POST /changes/:change/archive` runs `openspec archive <id> --json -y` only when
the engine's own Archive action is enabled, so it is refused (409) while another session of the change runs or
waits for the user (`actionClashes`) **and** while the Archive gate is closed (verify.md / every task done) —
stricter than "clashes only", chosen so the button never archives a change the Archive stage would not. A "Quick
archive" button sits in the Archive step's actions with an inline confirmation and shows the CLI's error.

**Core edits (beyond §4.1's list):** `pi/tools.ts` (two optional bridge methods and their tool definitions),
`policy.ts` and `agents.ts` (two tool names each), `builtin.ts` (one builtin skill). No session/scope core change.

**Not verified:** the Tauri window (only the browser, Playwright on `dev:fake` and the e2e suite); the npm/npx update
paths against the real registry (unit tests use fakes); a real model following the Summary or the SonarQube/Local env
templates; the custom-stage editor's "Open file" in WebView2.

### 4.11 Target repos, Open PR and staleness per repo (as built, Phase 4.1-4.3)

**Which repos — per change (redone 14 December 2026, user-directed; the workspace-wide list went the same day).** The legacy tool
port guessed the repos from the planning files (`proposal.md`'s "Affected repos" section, `ROUTING.md`, `REPOS.md`), and
the same store could give a different answer on a different day. That is gone: a change's repos are stored and read
back. There is no workspace-level list and no **Code repos** tab; a change starts with none.

- **A change's repos** (`OpenSpecScopeSettings.changeRepos[change]`, in `<dataDir>/openspec/<scopeId>.json`): the
  repos it touches, each a local folder or a remote repo (cloned on first use) and a howlness scope whose id is
  **derived from the target** (`scopeIdOfTarget`). The user picks them in the change's Code row of the progress
  sidebar (the same picker as the rail's Add, `components/RepoPicker.svelte`). Agents keep them up to date with the
  **`openspec_repos`** tool (`list`, `set`, `add`, `remove`; a folder path or `host/owner/name`; a target the app does
  not know becomes a workspace): the Propose prompt records the repos once it knows them with confidence after
  exploring the change with the user, taking candidates from `REPOS.md` (almost always a subset of it); Apply and
  Update change add a repo the moment it turns out the change itself must edit it, and remove one they added when it
  is clearly no longer needed. A repo that only blocks the change, relates to it or is read does not count.
  **Who picked** is kept: `OpenSpecScopeSettings.agentRepos[change]` lists (by `repoTargetKey`) what an agent added.
  An agent's `set`/`remove` never drops the user's picks (the tool says so in its result); the user can remove
  anything. Rows an agent added show an "auto" tag in the Code row. **Nothing picked means nowhere**:
  the code stages are refused (`stageNeedsRepos`: the stage's prompt uses `{target repos}` — Apply, Update change,
  Code review, Code quality, SonarQube, Local env), and once `proposal.md` exists the change says so on its own
  row (`ChangeRepos.warning`). Propose, Review and Open PR work on the store's files instead and are not gated,
  because Propose is where the repos are discovered.
- **Migration:** files written before carry a workspace-wide `repos` list. When the change list is read
  (`pruneChangeRepos`) every change without picks of its own gets that list once, and it is then dropped
  (`legacyRepos`); changes created afterwards start empty.
- **A plain OpenSpec root** (no `.openspec-store/store.yaml`) is its own code repo: one target (`self`), no setup,
  no worktree, sessions work in the scope folder exactly as before.
- **`REPOS.md` lists candidates, not the change's picks.** In the Code row, **Auto-detect from REPOS.md** reads
  the list on demand. Only checked and confirmed candidates are added to that change. `REPOS.local.md` overrides the paths
  (the tdd-workflow schema's convention) for whoever reads it.
- **Auto-detect from proposal.md** suggests only the repos listed under that change's **Affected Repositories**
  heading. Names are matched against the same repo lists, including local overrides; explicit remote URLs can
  also be picked without a list entry. As with the REPOS.md picker, nothing is added until confirmed.
- **A change's related pull requests** (`OpenSpecScopeSettings.relatedPrs[change]`, same file): other PRs the change
  depends on, each `{host, repo, number}` plus `agent: true` when an agent added it. The progress sidebar shows them
  in a Related PRs section under Code: approvals against the required count (`requiredApprovals`), how far the head
  is behind its base, and merged/closed/draft. The state is read live (`GET .../related-prs`, cached 20 s) and never
  stored; a failed read is a row error that the UI shows over the last known state. The user adds one with the repo
  picker (then a pick of the repo's open PRs or a number) and removes any; agents use **`openspec_related_pr_add`**
  and **`openspec_related_pr_remove`** (a PR URL, `host/owner/repo#N` or `owner/repo#N`; an agent cannot remove
  the user's entries), and `openspec_status` lists the tracked PRs. At most 20 per change.
  **Suggestions:** opening the + panel asks `GET .../related-prs/candidates` for open PRs that look related, in this
  order: the change's branch is the PR's head (`same branch`), a Jira-style key of the change (name, branch, then
  clarify.md and proposal.md) is in the head, the change's files mention the PR (a URL or `owner/repo#N`), the head is
  the branch an own repo is on. They are searched in the change's own repos, the repos its files mention and the repos
  of tracked PRs; the change's own PR (shown in Code) and tracked PRs are left out. Each is one click on Track and the
  panel stays open for the next; nothing is added without a click. The repo's own pick list (`related-prs/open?change=`)
  marks the same PRs and lists them first.

**Which branch:** `clarify.md`'s `Branch:` line (also `**Branch:**`, or a `## Branch` heading), validated
(the legacy tool's `validBranchName`), else `feat/<change>`.

**Worktrees:** `<dataDir>/worktrees/<scopeId>/<repo>-openspec-<change>` (the core's `ScopeStore.worktreePath`; `<repo>` is the
repo's name from `owner/name`, or the folder's name, so the editor windows of one change's several repos have distinct
titles). A worktree made earlier as `openspec-<change>` keeps that name and is still found, reused and trusted. It is on the
change's branch: the local branch, else a tracking branch of `origin/<branch>`, else a new branch from the default
branch (`origin/<default>` when it exists). A checkout of the repo that already has the branch (the user's own
folder, or another worktree) is used instead of adding one. Never switches the branch of an existing checkout;
serialized per repo; idempotent. Repo scopes are cloned through `ScopeStore.ensureCwd`. The legacy tool's "branch must contain
the PBI key" rule was dropped (there is no PBI). Worktrees are not removed by howlness yet (Archive leaves them; a
later cleanup can use `removeWorktree`).

**Prompts:** stages with `branch: true` get `{branch}` = the change's branch and `{target repos}` = per repo
"`<repo>` in its worktree for this change, `<path>` (branch `<b>`)" plus "edit, commit and push only there"; a missing
worktree or unknown repo is named as such (worded so the mock model's "ask me" trigger is not hit). When the store
folder is a git repo on another branch, the branch line says to switch to the change's branch before committing
there; when it is not a git repo, there is no branch line. **Apply prepares missing worktrees before it starts**
(a failure is named in its prompt); Code review/Code quality only read them. Sessions keep the scope folder as
their cwd and reach the worktrees by absolute path: PI tools take absolute paths, and the Copilot CLI's own
directory rules are unchanged (no `--add-dir`; howlness has no generic hook for extra session directories yet, and
the read-only policy only applies to review sessions).

**Open PR (4.2):** unhidden, an `extra` of the Propose step. Its skill resolves as before and falls back to the
new `bundled` stage field: the builtin **`pr-description`** skill (adapted from `pr-title-description-writing`,
with its PR template and Mermaid guide, using the actual repository and tracker hosts). It defaults on in recognized
OpenSpec stores only; explicit Configure and workspace choices take precedence.
Gated in the engine and the buttons by `openPrGate`: the store
folder must be a git repo with a GitHub `origin` ("needs a GitHub remote…"). The prompt commits the change's
OpenSpec files on the change's branch (switching to it first) and opens or updates the PR there.
**PR chips** come from `GitHubHosts.prFor` (passed to `registerOpenSpec` as `prFor`; cached 30 s): the store's PR
for the change's branch and each target repo's PR in the Repos row, and the store's PR per active change in the
OpenSpec tab's change list (`GET …/openspec/prs`, at most 30 changes).

**Staleness (4.3):** `RunnerDeps.repos` replaces the single-folder reading: one `CodeChange` per target repo that
has a checkout for the change (named `owner/name`), plus the store folder while it is itself a target or no target
repo is checked out yet. `CheckRun.sources` already carried the names; the strip now says
"out of date · `<repo>` changed · `<time>`" when there are several places, and the tooltip names them.

**API:** `GET …/changes/:change/repos` → `ChangeRepos` (`branch`, `branchSource`,
`single`, `hasProposal`, `warning`, `store { current, host, repo, pr }`, `repos: TargetRepo[]` with `target`,
`state` `ready | missing | no-scope | error`, `dir`, `worktree`, `current`, `changed`, `suggest`, `pr`, `agent`; `missing`);
`PUT …/changes/:change/repos` (`{ repos: RepoTarget[] }`) saves the picks → `ChangeRepos`;
`POST …/changes/:change/repos/prepare` → `PrepareReposResult`; `GET …/openspec/prs` → `OpenSpecPrs`. Routes live in
`repo-routes.ts`. The save validates first (a folder that is gone, or a target that is not a folder or
`host/owner/name`, is refused before anything is written), and a change's picks for a change that is gone are
pruned when the change list is read.

**Hooks for later work (5.2 Local env):** `TargetRepos.resolve(scope, root, changeRef(root, files))` gives every
target repo's folder for the change (`dir`, on the change's branch) and its GitHub repo; `TargetRepos.prepare`
makes them exist; `registerOpenSpec` returns `repos`. A Local env stage can take `{target repos}` as-is, or read
`ChangeRepos` to run services per repo.

**Core edits:** `main.ts` passes `prFor` to `registerOpenSpec` (one line). Nothing else in the core changed.
**Fixed on the way:** the OpenSpec tab re-ran `openspec.attach()` whenever state it read changed, reloading the
overview and the change in a loop (hundreds of requests a second while the tab was open); the effect now tracks only
the scope id (`untrack`).

**UI:** the Repos row sits in the Sessions-tab OpenSpec panel (and the tab's change detail) right after the
Workspace Master button, before the Checks strip: the change's branch, the store's PR chip (when the store is not a
target itself), one line per repo ("this folder" for the store) with branch or checkout warnings such as
"no branch", "no worktree yet", or "not in howlness", its PR chip and Add, and **Prepare N worktrees**.
The expected branch has no status text. Uncommitted files show a dot icon with the count in its tooltip and
accessible name. It polls every 15 s.
Verified with Playwright on `dev:fake` and the e2e suite; the Tauri window was not checked (other howlness
processes were running).

### 4.12 As built (Phase 5, items 5.1, 5.4, 5.6)

Coordinated by the OpenSpec port session while the user was away; the decisions below were taken without asking.
New code is in new files (engine: `memory.ts`, `shipped.ts`, `parityRoutes.ts`, `src/builtinJava.ts`; UI:
`MemorySection`, `ShippedStages`, `needs.ts`, `parity.ts`, `parity.css`, `lib/notifyText.ts`); everything shows in the
**Sessions-tab panel** first (user-directed), Settings in the OpenSpec tab gets the shipped-stage toggles too.

**5.1 Memory** (port of the legacy tool's `src/memory.js`, `memoryNote.js` and the memory tools of `askServer.js`).
- **Scope:** one memory per folder or repo, `<dataDir>/memory/<scopeId>.json`, removed with the scope.
  The legacy tool had one memory for its whole workspace; two howlness folders are usually two products. It began as one memory
  per OpenSpec folder (`<dataDir>/openspec/memory/`) and was later generalized — see §4.17.
- **Who sees it:** every session of the scope gets `<agent_memory>` (the rules and the notes, highest priority first)
  through `addPromptContributor` when it opens, and the four tools through `addToolHostContributor`. This is universal:
  a plain folder, an OpenSpec folder, a tagged session and an untagged one all get it — a session with no repo or folder
  included, because it runs in the app's own private folder, which is a scope like any other. The legacy tool re-sent the list before
  every message; here it is the list when the session opened, and the text says
  `memory_list` shows it now. Copilot CLI sessions (no howlness tools yet, §4.6) get the list read-only with a pointer
  to the tab.
- **Semantics kept from the legacy tool:** `MEMORY_PRIORITIES` low/normal/high, `MAX_MEMORIES` 40, `MAX_MEMORY_TEXT` 400, same
  text refreshes instead of duplicating, a full memory evicts the oldest lowest-priority note and never a higher one
  (409 otherwise), an agent cannot delete a note while a lower one exists (the user can), secrets are refused, at most
  12 writes per turn (the turn comes from `run.start`, `TurnTracker.current`). Tool results are text, refusals
  included ("Not saved: …"). The legacy tool's `memory_update` is kept as well. `by: 'copilot'` became `agent` (old files read back).
- **Tools:** `memory_save`, `memory_update`, `memory_delete`, `memory_list` are generic: `MemoryBridge` on
  `ToolHostExtensions.memory` in `pi/tools.ts`, so a feature contributes its own memory the same way.
- **Routes:** `GET/POST /api/scopes/:id/memory`, `PUT/DELETE /api/scopes/:id/memory/:memoryId`
  (`AgentMemoryState`); writes by the tools or the routes publish `memory.changed`, which refreshes the UI. The old
  `/openspec/memory*` paths still work as aliases over the same store.
- **UI:** the scope's own **Memory** tab, next to Sessions, Source control, Artifacts and My Notes, full page:
  priority select per row, click-to-edit text, who wrote it, delete, sort (the legacy tool's four), add. The OpenSpec panel keeps a
  collapsible **Memory** section at the bottom of its Store tab, on the same data.

**5.4 SonarQube, Code quality, java-conventions.**
- Code quality already was a built-in check stage (Phase 2), so only SonarQube is "shipped": `SHIPPED_STAGES`
  (`shipped.ts`) reuses the generalised the legacy tool template of `EXAMPLE_STAGES` (local `sonarqube-howlness` container on
  127.0.0.1:9099, never a remote server, no tracked file changed, token never echoed, `git status` unchanged at the end).
  It is **on by default** and switched app-wide (it needs Docker, so a user who does not use it turns it off):
  `OpenSpecSettings.shippedStages` (optional, only written once the user chooses; an explicit `false` turns a shipped stage off, and a key saved under a stage's old name still counts for the renamed stage), `GET/PUT /shipped-stages`.
  When on, `OpenSpecState.stages()` passes it to `mergeStages` as an extra after the Summary, so it gets a button, a row
  in the Checks strip, an editable template and skill like any stage. A custom stage of the same name (for example the
  imported example, edited) runs instead and the toggle says so. The UI toggle sits under the Checks strip in the panel
  and in the OpenSpec tab's Settings.
- `java-conventions` is a builtin skill (`src/builtinJava.ts`, registered in `builtin.ts`), ported from the legacy tool's
  `new-java-conventions` without its team-specific parts: platform names, the logging library (now "the repo's logging
  library"), the claim that the build enforces every rule (now "blocking when the repo's build or architecture tests
  enforce them"), the Java version, and the BCE structure rules now apply only when the repo uses that layout; the
  repo's own conventions win. Apply (tell the developer), Code review (report by rule ID) and Code quality (fix) carry
  one line pointing at it for .java files only (`JAVA_SKILL`); the Phase 2 test that kept "java" out of the built-in
  templates now allows exactly that line.

**5.6 Notifications and badges.** Checked: desktop notifications (`store.svelte.ts` → `notify`) already fired for
tagged sessions on questions, approvals and finished turns, and the rail's change groups already showed a needs dot.
Added: `notifyTitle` gives tagged sessions "howlness — harden-auth · Review needs you" / "… · Review finished"
("Workspace Master" for a change's Workspace Master; untagged sessions keep the generic titles), and the panel's change picker
shows a **needs you** badge next to the picked change, marks the other changes' options, and lists the other changes
that need you as buttons that pick them (`needsByChange`, the `liveState` rule).

**Core edits (beyond §4.1's list):** `pi/tools.ts` (`MemoryBridge`, four tool definitions), `sessions.ts`
(`collectToolHostExtensions` copies `memory` too), `policy.ts` and `agents.ts` (four names each), `builtin.ts` (one
skill), `pi/mock.ts` (a `[system <text>]` trigger that quotes the system prompt's matching lines, for tests),
`store.svelte.ts` (notification titles), `scripts/chat-suite.mjs` (the new test files).

**Not verified:** the Tauri window and real OS notifications (browser only: Playwright on `dev:fake` and the e2e suite;
the title text is unit-tested); a real model following the memory rules or the SonarQube template against a real
Docker SonarQube; the java-conventions skill on a real Java repo.

### 4.13 As built (Phase 5, items 5.2, 5.3, 5.5)

Coordinated by the OpenSpec port session while the user was away; the decisions below were taken without asking.
New code is in new files (engine: `features/openspec/localenv.ts`, `feature-env.ts`, `reviews.ts`, `env-routes.ts`,
`src/mcp-kubernetes.ts`; UI: `LocalEnvSection`, `ChangeReviewsSection`, `TextOverlay`, `envApi.ts`, `parity-env.css`).
Everything shows in the **Sessions-tab OpenSpec panel** right after the Checks strip (and in the OpenSpec tab's change
detail): Code reviews, PR comments, then Local env.

**5.2 Local env / K8s env** (port of the legacy tool's `src/localEnv.js`, `LocalEnvSection.js`, `public/js/remoteEnv.js`).
- **Stages:** Local env (the legacy tool's template, generalised in 4.4; env.json now also asks for file `links`, and each `cwd` must
  be a repo folder of the change or `{env folder}`) and a new **K8s env** stage (`feature-env.ts`, the legacy tool's
  `featureEnvStep` prompts) are **shipped stages** (5.4's `SHIPPED_STAGES`), Apply-step extras, **on by default** in
  every OpenSpec workspace (they start processes or reach a cluster, so the app-wide toggle switches them off); the
  same toggle as SonarQube. The stage is named **K8s env** (renamed from Feature env; saved settings and sessions under
  the old name still mean it). A local-to-local link runs as a Local env session; a pair with a cluster service as
  K8s env. K8s env
  finds the change's deployment by the change id or the last part of its branch (no PBI number in howlness), asks when
  nothing matches, only reads the cluster unless the user's notes ask for one change, and records `remote: true`
  services and `type: "configmap"` links (`state`, `current`, `checkedAt`, `check`) in env.json. The legacy tool's per-link Link/
  Unlink/Refresh/Link-services cluster prompts are back as one-click K8s env sessions (4.14).
- **Engine** (`localenv.ts`, `LocalEnvs`): `cleanManifest`/`readManifest` (the legacy tool's schema: `start`, `services[{name, repo,
  port, url, health, start{command,cwd}, stop{command}, remote, namespace, deployment, feature}]`, `links[{from, to,
  setting, file, key, value, unlinkValue, type?}]`; health and URLs of local services must be on localhost),
  `status` (port probe on 127.0.0.1/::1, health URL < 500, "starting" for 120 s after a Start, remote services probed by
  URL only, file links read with the legacy tool's `readSetting`, cluster links as recorded) and `act`. **Safety:** commands only
  from env.json in the env folder; `cwd` and link files must resolve inside the env folder or a target-repo checkout
  of the change on its branch (`ChangeRepos` `ready` dirs, the store itself when it is the target); a Start runs with a
  shell in the background, output appended to `<env folder>/<service>.log`; Stop runs the declared stop command, else
  ends what listens on the port (`netstat`/`taskkill` on Windows, `lsof` elsewhere); a link writes only a file of the
  env folder or one git ignores in a checkout (`git check-ignore`), never env.json; remote services and cluster links
  are refused. Process, network and git calls are injected (`LocalEnvDeps`) so unit tests touch nothing.
  **Windows finding:** a `detached` `cmd.exe` (DETACHED_PROCESS) started console programs such as `node.exe` without
  running them, so on Windows the service shell is attached and `unref`'d (Windows does not end a child with its
  parent); elsewhere it is detached (own process group).
- *(Superseded by 4.14: links guessed from the code, the live check scripts and the environment text for agents are
  now ported.)*
- **Routes** (`env-routes.ts`): `GET/POST …/changes/:change/env` (`LocalEnvStatus`, `LocalEnvActionInput` →
  `LocalEnvActionResult` with the new status and the service to restart after a link), `GET …/env/runbook`,
  `GET/PUT …/env/runbooks/:repo?env=local|k8s` (one runbook per repo and environment, same etag rules),
  `GET …/env/log?service=` (last 16 KB).
- **UI** (`LocalEnvSection`): hidden until env.json, its error or RUNBOOK.md exists; services with a status dot, port,
  open link, log, Start/Stop; **Start all** when env.json has `start`; the selected env's runbook of the repo in an
  overlay; K8s services (read-only) and Links in one row for both environments (`LinkAction`): the same button, word
  and states for a file link and a ConfigMap link; a cluster link shows that same button behind a one-time review of
  its exact target (context, namespace, ConfigMap, key, deployment), and a "Read" button while the cluster has not
  said what the setting holds. Polls every 10 s. Unmatched services and links appear under **Other services** only when the change has a code repo.
- **Runbooks, one per repo and environment** (`runbooks/<repo>.local.md`, `runbooks/<repo>.k8s.md`): the Local env
  stage writes the local one, the K8s env stage the K8s one (no migration: a `<repo>.md` from before is
  ignored). The Code row shows the icon of the tab's environment: the file when it is written, a sparkle with a dot
  when it is not. The sparkle opens a session with a prefilled prompt for the user to edit (K8s asks for the
  `kubernetes` MCP); on the K8s env tab when the K8s env stage or that MCP is missing, a dialog says so with a button
  to each setting. Once env.json exists, `localEnvText` tells every session of the workspace where the runbooks are
  and which of them exist.

**5.3 Kubernetes MCP, opt-in** (port of the legacy tool's `src/copilot/kubernetesMcp.js`).
- **Generic per-session MCP allowlist (core hook):** an MCP server entry may say `onRequest: true`; it is then attached
  only to sessions that ask for it by name. A session asks through `SessionHost.create({ mcp })`, else its preset's
  `mcp` (`.agent.md` frontmatter `mcp:` list, kept on save), stored as `SessionRecord.mcp` and shown as
  `SessionSummary.mcp`; `sessionMcpConfig(cwd, requested)` filters for PI and `copilotMcpServers(cwd, requested)` for the
  Copilot CLI. `POST /api/scopes/:id/sessions` accepts `mcp` too. Every other server behaves as before.
- **Tool restrictions:** `McpServerConfig.disabledTools` become `toolExposure: hidden` for PI (not registered) and are
  refused in both permission paths (`disabledMcpToolDenial`, matching `mcp__s__t`, `s-t`, `s(t)`, `s/t` and a generic
  Copilot tool whose title names the tool) — the legacy tool's `--deny-tool` flags.
- **Preset** (`mcp-kubernetes.ts`): `GET /api/mcp-presets`, `POST /api/mcp-presets/kubernetes/install` writes the
  user-level `kubernetes` entry: `npx -y kubernetes-mcp-server@0.2.0`, `onRequest: true`, the legacy tool's six destructive tools
  disabled (`pods_delete`, `pods_exec`, `pods_run`, `resources_create_or_update`, `resources_delete`,
  `resources_scale`), and `KUBECONFIG` = `HOWLNESS_KUBECONFIG`, else the first `KUBECONFIG` path, else `~/.kube/config`
  when present (the legacy tool's team kubeconfig name dropped). **Nothing ships with the app:** `npx` fetches the npm package (a
  small Node wrapper) and this platform's ~88 MB build on the first start, so installing the preset only saves the entry
  (no download, no network) and the first Kubernetes session downloads it (tools may connect after the turn begins; a
  download that outlives the connect wait works on retry). The preset reports `installed` when `npx` is on PATH
  (`unavailable: npx is not installed` otherwise). An entry an earlier version wrote for the program that used to ship
  or live in `<dataDir>/tools/kubernetes-mcp-server`, once that file is gone, is rewritten to the npx entry at start-up
  (`migrateKubernetesPresetEntry`); a working or hand-made entry is left alone and Reinstall replaces it.
  `HOWLNESS_KUBERNETES_MCP_BINARY` points the preset at a local program instead of npx (tests, development). The MCP
  servers screen has a Presets row with Install and an "on request" badge.
- **Who gets it:** a custom or shipped stage may list `mcp` (`CustomStage.mcp`, validated names, at most 5); the
  runner passes it to `create`. K8s env lists `kubernetes`; nothing else does, and no session gets it globally.
- **Gaps:** `start_session` does not pass `mcp` (a Workspace Master's children get their preset's list only); clicking
  Install again overwrites a hand-edited `kubernetes` entry; the exact MCP tool names the Copilot CLI reports are
  inferred, not observed.

**5.5 Code-review documents and PR-comment triage** (port of the legacy tool's `src/codeReviews.js`, `CodeReviewDoc.js`,
`ReviewComments.js`).
- **`{review folder}`** = `<dataDir>/openspec/reviews/<scopeId>/<change>` (a template variable, `StageRunner.reviewFolder`).
  Code review's template now writes one Markdown file per repo there, named after the repo's short name
  (`widgets.md` for `acme/widgets`), replacing older ones; its follow-up context says so too. The runner creates the
  folder when the prompt names it and starts Code review on the `code-reviewer` preset, which is asked to write only
  there: howlness enforces no scope of its own since the read-only review gate was removed.
- **Staleness:** `reviews.ts` lists the folder (newest first, at most 50) and marks a review out of date when the code of
  its repo (matched by name to the Checks strip's `CodeChange` places, `StageRunner.codeReadings`; any place when none
  matches) changed more than `CHANGE_SLACK_MS` after the file was written. Routes: `GET …/changes/:change/reviews`
  (`ChangeReviews`), `GET …/reviews/:name` (validated `*.md` names only, 2 MB max).
- **PR comments:** the Source control tab's code (5.8) is reused, not copied: `source-control.ts` now exports
  `prCommentsService({ hosts, sessions })` (`comments(checkout)`, `triage(scope, checkout, ids, { openspec, title })`),
  passed to `registerOpenSpec` as `prComments` (one line in `main.ts`). `GET …/changes/:change/pr-comments` lists each
  target repo's PR and the store's own (when the store is not a target), reading comments only in a folder that is on the
  change's branch (else it says why); `POST …/pr-comments/triage { name }` starts the read-only `pr-comment-triage`
  session in that checkout, tagged `{ change, stage: 'PR triage' }` (a tag no stage rule knows: it lists with the change
  and its cost counts as "other"). Replies and resolving stay in the Source control tab.
- **UI** (`ChangeReviewsSection`): "Code reviews" (✓/↻ like the Checks strip, opens the rendered document in an
  overlay) and "PR comments" (PR chip, "N open" expands the open comments, **Triage**; gh is asked every 60 s).

**Checks strip flake (Phase 4.1-4.3 report):** an unticked check was re-ticked because any reading that changed
*another* check's state (Code review starting) reset every tick, and overlapping loads (poll, event, after Run) could
land out of order. Ticks are now reset per check, only when that check's own state changes; only the newest load lands;
and the strip keys on the change id, so a reloaded `detail` object no longer blanks and refetches it.

**Core edits (beyond §4.1's list):** `mcp.ts`, `pi/mcp.ts`, `pi/permissions.ts`, `sessions.ts`, `agents.ts` (the MCP
allowlist and disabled tools, generic), new `mcp-kubernetes.ts` and its routes in `main.ts`, `source-control.ts`
(`prCommentsService`, a refactor of the triage route), `main.ts` (`prComments` for `registerOpenSpec`),
`McpServers.svelte`/`store.svelte.ts` (presets), `test/helpers/engine.ts` (cleanup retries).

**Not verified:** the Tauri window (browser only: Playwright e2e and `dev:fake`); a real `npm install` of the
Kubernetes server and a real cluster (runners are injected); a real model following the Local env, K8s env or new
Code review templates; Linux/macOS process handling (`lsof`, detached shells).

### 4.14 The legacy tool catch-up (as built, the legacy tool `a5c73e1`–`53ca32d`)

The OpenSpec port was read from a the legacy tool checkout that predated its last commits. The legacy tool's `localEnv.js`, `remoteEnv.js`
and `LocalEnvSection.js` did not change after `dca8149` apart from line endings, so what those commits changed was two
behaviours of the Sessions tab (the Local env / K8s env features 4.13 left out are covered at the end of this section):

- **A deleted or cleared session keeps its cost in its change's total** (the legacy tool kept the credits on the removed session's note).
  The core gets one generic hook, `SessionHost.addRemoveListener(listener)`, called with the session and the scope's
  sessions just before it is deleted or its history is cleared, before a clear zeroes its own cost and tokens (ADR-0051;
  sub-agents first, while their parent is still there). OpenSpec's `RemovedCosts`
  (`cost.ts`, `<dataDir>/openspec/removed-cost/<scopeId>.json`) adds the session's `costUsd` per change and stage,
  resolving the tag through the parent chain like `changeCostSessions`; `StageRunner.detail` adds those items to the
  per-step `cost`, and the change refreshes through `openspec.changed`. Removing a folder forgets its file. The delete
  confirmations of the rail say so in an OpenSpec folder.
- **Earlier sessions are archived by the panel** (the legacy tool replaced its Earlier view with auto-archive plus an Archived
  view). `earlierSessions` (`lib/openspec/earlier.ts`, the legacy tool's `splitSessions`) picks the finished sessions of a change
  that no longer belong to the conversation: with the change's Workspace Master, everything it did not start or message
  since the user's last request; without one, sessions older than a day or superseded by a newer session of the same
  stage. Never picked: sessions that work, wait for the user, failed or were interrupted, the open one, ones that never
  ran a turn, Workspace Masters, sub-agents, temporary and untagged sessions. `archiveEarlier` runs from an `$effect` of
  `ScopePage` (every tab of an OpenSpec folder, since 4.15; the panel ran it before), asks once per session and
  never removes a worktree. They are listed under their change's own Archived fold in the rail (4.15); **Restore also
  opens the session** (it is opened first, then unarchived), otherwise the next pass would put it straight back.
- **Not ported:** The legacy tool's menu sizing and "span the list bar" CSS fixes (the rail has its own menus).

**Local env / K8s env, the rest of the legacy tool's feature set** (the 4.13 "not ported" items, done on request):
- **Links guessed from the code** (`scanReferences`, `LocalEnvs.#detectedLinks`): service A calls B when A's checkout
  mentions B by name (name, kebab, snake, camel forms); the call is local when a file of A's checkout, or a script
  of the env folder (never env.json, secrets, logs), names `localhost:<B's port>`. Bounded (4000 files, 200 kB each, build
  folders skipped) and cached 30 s. They show as `auto` links (a "detected" chip, a tooltip saying where) with no buttons,
  and never when env.json already declares the pair.
- **K8s env setup** (`remote-env.ts`, `POST …/changes/:change/env/session`): Link services uses an agent to
  discover the setting, exact kubectl context, namespace, ConfigMap/key, consuming deployment and two endpoint
  values, and refresh reads the recorded ConfigMap links again. A deployment is found by starting the K8s env
  stage from the Apply step's menu, or by drafting a repo's K8s runbook (its runbook sparkle, or the graph's link
  drop between two lanes). Cluster setup only reads. Local file setup and toggles work as before, including a local
  service pointing at a remote one.
- **Approved cluster links** (`cluster-links.ts`, `POST …/changes/:change/env/cluster-link`): review the exact
  target and both values in the Progress panel, then approve once. A legacy link with no context can use an expressly
  selected allowed context. Approval is kept in the app's OpenSpec settings, separate from agent-written env.json.
  It is bound to the proposal, kubeconfig identity and both resource UIDs. Changing the target requires a new review.
  Workspace kubectl read/write, an allowed non-production context, and Kubernetes permissions are all required.
  The app does not run agent check scripts for these links or use the current context as a fallback.
- **Link and Unlink** apply one conditional JSON patch to the key and only restart the deployment that consumes it.
  The engine validates the existing value, the deployment's reference and the current approval revision. It waits
  for the matching rollout, not just any ready deployment. On a confirmed rollout failure it restores the prior
  value only if that config revision and rollout are still its own. A timeout or unknown result is not a reason to
  roll back. The panel reports config and rollout separately; readiness does not verify runtime requests.
- **The environment for agents** (`localEnvText`): `env-routes.ts` keeps the last text per change; a tagged session gets
  it with its prompt (a snapshot, `envGuidance`), `openspec_status` and the Workspace Master's child-finished reports carry a
  fresh one in the digest (probe given up after 4 s, 1200 characters). Nothing is told until an env.json exists.
- **Next steps:** tagged sessions and the Workspace Master are told to offer "Local env" once runnable code exists and before
  any commit, push or pull request.
- **UI:** the section has the legacy tool's two tabs, **Local** and **K8s env** (a dot per tab, a spinner while a K8s env
  session works), the Read cluster action in the Code header, links made by dragging one lane's Link half onto another's
  in the graph, target review and one-click Link/Unlink, and stays visible when only the K8s env stage is on. Not ported:
  grouping services by repo, copy buttons and VS Code / folder shortcuts (howlness has its own Source control and
  Artifacts surfaces).

### 4.15 Final check against the legacy tool (as built)

A browser walk and a feature-by-feature comparison, run before the legacy tool's OpenSpec workspace is retired.

- **Screens:** `e2e/screens.spec.ts` opens every top-bar section, every scope view of a plain folder and of an OpenSpec
  store, every change (active and archived), artifact tab, spec and the OpenSpec settings, then the Sessions panel, at
  1440×900 and at the smallest window the shell allows (1000×700). After each screen it fails on a script error, a failed
  request, a Vite overlay, sideways scrolling, "undefined" / "[object Object]" / "NaN" in the text, or an empty screen,
  and keeps a screenshot. The full suite (`npm run test:e2e`) was green with it: 33 browser tests.
- **Found and fixed:** (1) at 1100 px and below the main column collapsed to ~20 px, so the scope tabs could not be
  clicked: `theme/overrides.css` re-applied the three-column template that `workspace.css` replaces with the stacked layout
  of narrow windows, and the stacked page squeezed the tab row to 1 px (`ScopePage.svelte`). (2) An archived change asked
  for its code reviews and PR comments, which only exist for active changes (404 twice per visit): the section is now
  hidden for archived changes, like Local env. (3) The OpenSpec tab's toolbar clipped its reload button in the 270 px
  list column: the row wraps. (4) A the legacy tool feature that was missing: **Clear** in the chat menu. *Clear view* hides the
  conversation up to now (kept per session in the browser; a waiting question or approval stays) and *Clear and forget*
  removes an ordinary session and opens a new draft; for the Workspace Master or a Change Master, *Delete history* clears
  the conversation in place and the lead stays in the sidebar, empty (ADR-0023); its own cost and token totals reset while
  a Change Master's spend stays in the change (ADR-0051).
- **Accepted differences from the legacy tool** (all by design, see §2.2 and PLAN.md §1): Jira auto-propose and the PBI/specs-repo
  set-up (`AutoProposeSettings`, `PbiSetup`, `ProposeSetup`; a change is found on disk, not through a PBI), Figma
  screenshots (`ChipPreview`), showing or hiding a session in the Copilot desktop app, AI credits (USD from the model
  catalog instead), and the legacy tool's popover-style "Prepare repos" panel (a row with buttons).

### 4.16 Sessions tab parity pass (as built)

A second comparison, side by side with a running the legacy tool workspace (`#/openspec/<PBI>`) and the Howlness Sessions tab of the same
kind of store, after the first one missed that the Sessions tab *looked* and *behaved* unlike the legacy tool's. The legacy tool's workspace has
three parts: the step rail, the chat and the "Copilot sessions" list; Howlness keeps its own layout (the folder's rail
holds the sessions of every change, the panel on the right holds the step rail), but each part now follows the legacy tool's rules
and visuals. The legacy tool's `ws-*` styles were already in `theme/workspace.css`, so the Svelte parts reuse those classes.

| Gap found | Before | Now |
|---|---|---|
| Session rows | A plain row with both a title and a stage chip | The stage tag is the only name shown on stage rows; status, age and the session menu still apply. Ordinary sessions keep their names and Rename action. |
| Identity | Every Apply session had a stored title | Stage sessions keep their ID and structured stage/change, with no stored or editable title. The rail and chat show the stage tag; search, links and notifications use a derived `Stage · change` label. Separate runs keep their own history, status and timestamps. |
| Order | Newest first | Needs you, running, failed, idle; newest first inside each (`byAttention`) |
| Job stages | A full row | One line for Open PR, E2E Validation, Code review, Code quality, SonarQube and Local env; the line under the name only while one needs you or failed |
| Workspace Master | A small dashed button ("Start Workspace Master") per change, and a second one in the panel | the legacy tool's **Workspace Master** card: tag, cost, "Whole change", what it does ("Orchestrating… Code review"), age; not started, it is one dashed line. **Launched by the Workspace Master** hangs under it (`ws-launched`). The duplicate in the panel is gone (the OpenSpec tab keeps its button) |
| Earlier sessions | Archived only while the panel was mounted, and listed together in one Archived fold of the folder | `archiveEarlier` runs from `ScopePage` (every tab of the folder); each change has **its own Archived · N** fold (Restore, Delete all…) and the empty list says "Nothing pending. N sessions are archived." A session that never ended a turn is also put away after a day |
| Restore | Unarchived, then opened: the folder put it straight back as an earlier session | Opened first, then unarchived |
| Step rail | A three-segment bar plus every stage button of every step in one grid (Code review and Code quality twice, again in Checks) | the legacy tool's step rail: ✓ / number / spinner / "?" marker, name and a line (done, `96/97 tasks`, ready to archive), the step's cost, **Open / Answer** while a session works on it, and a **⋯ menu with the other actions of that step** (hint: again, working, why it waits); **one Next: … button** under it; the review gate is one "🔒 Apply is locked" row. Checks keep their own section and are left out of the menus (Local env and K8s env stay in the Apply menu: the section for them only shows once env.json exists); Quick archive moved into the Archive menu (`StepMenu`, `steps.ts`) |
| Checks | ▲ ▼ on every check | Only in "in order" mode, as the legacy tool |
| Change list | "Applying· Harden…" (missing space) | Fixed |

The rail gets this through the generic hook, not by importing the feature: `RailGroup` has `describe(session)` (a
`RailRowInfo`: tag, dot, line, cost, compact) and `archived` (the group's own archived sessions); `rail.svelte.ts`
fills them from `lib/openspec/sessionList.ts` (pure, unit-tested) and the groups that are shown own their archived
sessions, the folder's Archived fold gets the rest. Select mode ("Select sessions…") still shows the plain rows with
their checkboxes. Not ported: the repo chips (a folder is one repo), "touched repos" tags and the result links of job rows
(**review →**, **PR #n ↗**), which need data the engine does not record per session, the Q&A bubble of a step, and
The legacy tool's header row for the change (the panel's change picker and title line play that part).

---

### 4.17 Memory everywhere (as built)

The memory of §4.12 (5.1) was first written for OpenSpec folders only: tagged sessions got the prompt note and the
tools, untagged sessions got nothing, the file lived under `<dataDir>/openspec/memory/` and the routes under
`/openspec/memory`. The ask was a memory per folder or repo, for every session, so the code moved out of the feature
and the feature now only contributes it.

- **One implementation, core.** `apps/engine/src/features/openspec/memory.ts` became `apps/engine/src/memory.ts`.
  The rules are unchanged (priorities, `MAX_MEMORIES` 40, `MAX_MEMORY_TEXT` 400, same-text merge, eviction of the
  oldest lowest-priority note, 409 instead of displacing a higher one, agent delete only while nothing lower exists,
  secrets refused, 12 writes per turn) — the file is a move plus a generalized doc comment.
- **Storage.** `<dataDir>/memory/<scopeId>.json` (`paths.memory()`), beside `notes/`. `ScopeMemory.#importLegacy`
  copies an existing `<dataDir>/openspec/memory/<id>.json` over once, so folders that already had a memory keep it and
  the old directory can be deleted by hand.
- **Universal, not opt-in.** `main.ts` owns the `ScopeMemory` and the `MemoryTurns`, and registers a prompt contributor
  and a tool-host contributor on the session store with no filter: every non-null scope gets `<agent_memory>` and the
  four tools, OpenSpec folder or not — the app's own private folder (the sessions with no workspace) included.
  `scopes.use({ removed })` deletes the scope's file. Copilot CLI sessions still see the list read-only.
- **Routes and events.** `GET/POST /api/scopes/:id/memory`, `PUT/DELETE /api/scopes/:id/memory/:memoryId`, publishing
  `memory.changed` (`EngineEvent`, carrying the scope id) instead of overloading `openspec.changed`. The
  `/api/scopes/:id/openspec/memory*` paths stay as aliases over the same store, so the panel and the parity e2e keep
  working.
- **UI.** A fifth scope view, **Memory** (`Memory.svelte`), next to Sessions / Source control / Artifacts / My Notes:
  the whole list on one page with count against the cap, sort, per-row priority, click-to-edit, delete, and the add box.
  The OpenSpec panel's collapsible section stays, using the same component shapes and the new event.
- **Tests.** `apps/engine/test/memory.test.ts` (store, scope files, legacy import, tool text, per-turn cap, and the
  `main.ts` wiring asserted through `collectToolHostExtensions` for a plain folder, a null scope and the copilot
  backend). The parity integration test now expects an untagged session of an OpenSpec folder to see the note too.

---

### 4.18 The Specs lane (as built, ADR-0060)

The graph now shows the store's own pull request as a lane, so Commit, Push, PR, CI and Merge of the change files read
like a code repo's.

- **Engine.** `ChangeReport.specs` (`ReportSpecs`: a `ReportRepo` without `flags`, plus `changeFiles`) is built by
  `specsInput` in `features/openspec/report.ts` from the store's facts, which `gatherReport` reads like a target's. It is
  null when a target is `self`. It adds no flag and does not touch the headline or `reportText`.
- **Model.** `changeGraph.ts` puts a `kind: 'specs'` lane (`SPECS_LANE`, steps `SPECS_STEPS`) first in `lanes`; code lanes
  follow. `specsRepoOf` uses `report.specs`, else falls back to `repos.store` (archived changes skip the report). With a
  `self` target the code lane gets `holdsSpecs` and no extra lane is drawn.
- **Drawing.** `ChangeGraph.svelte` computes each lane's height (`envRowsOf`, `bandAboveOf`, `headAboveOf`) so the specs
  lane has no environment rows or Link pill; `ChangeGraphColumn.svelte` draws its head. The header's store-PR GitHub icon
  (`changeLinks`) is gone.
- **Not changed.** The stage actions of the lane still use the shared Open PR stage; the store's PR is not a flag.

---

## 5. Parity map (legacy feature → howlness phase)

| The legacy tool capability | Phase | Notes |
|---|---|---|
| Detect OpenSpec change | 1 | On disk instead of via PRs |
| Change list + progress | 1 | |
| Artifact browse/edit | 1 | etag-guarded writes |
| Task checklist | 1 | Read in 1, tick in 2 |
| Delta spec diff | 1 | |
| Spec browser | 1 | New (the legacy tool had none) |
| Validate (CLI) | 1 | New (the legacy tool had none) |
| Stage actions, gates, next action | 2 | |
| Stage prompts/skills settings | 2 | |
| Sessions per change/stage | 2 | |
| Follow-up prompts | 2 | |
| Workspace Master + run_stage | 3 | Mostly existing infrastructure |
| Open PR stage | 4 | Needs a builtin PR-description skill |
| Code checks staleness (`actionRunState`) | 4 | |
| Target repos / worktrees per change | 4 | Explicit per-store setup and per-change picks since 14 December 2026 (4.11) |
| Human summary | 4 | Figma part dropped |
| Questions & decisions log, corrections/retro | 4 | Needs `ask_user` history per stage |
| Cost per step | 4 | `costUsd` instead of credits |
| Store/CLI version and skill update | 4 | Port of `openspecCli.js` |
| SonarQube, Local env stages | 4, 5.4, 5.2 | Importable custom stages (4.4); SonarQube (5.4), Local env and K8s env (5.2) also ship as optional stages |
| Local env panel, feature-branch deployments | 5.2, 4.14 | env.json status/start/stop/link, Local and K8s env tabs, detected links, live check scripts, one-click K8s env sessions |
| Kubernetes MCP | 5.3 | Opt-in preset, attached only to sessions that ask (`onRequest`) |
| Code-review documents, PR-comment triage | 5.5 | `{review folder}`; triage reuses the Source control tab's |
| Jira auto-propose, PBI board, Figma | — | Non-goal |
| Memory panel | 5.1, 5.17 | One memory per folder, for every session (4.17) |
| Credits of deleted and cleared sessions, Earlier → auto-archive | 4.14 | Deleted and cleared sessions keep their cost in the change; finished sessions outside the conversation are archived |

---

## 6. Risks

| Risk | Mitigation |
|---|---|
| Schemas differ between stores (custom artifacts) | Schema-driven artifact order and a fallback default schema; fixture tests for both `tdd-workflow` and the default schema |
| OpenSpec CLI changes its JSON | Files stay the source of truth; the CLI is only for validate/archive/doctor; parse defensively and pin a tested version range |
| `fs.watch` unreliability on Windows/network drives | Debounce + polling fallback |
| Archive moving a folder under a running session | Server-side `actionClashes` check, not just the button |
| Prompts tuned for Copilot CLI + Claude | Re-tune on OpenRouter models during Phase 2; keep the templates editable |
| Feature creep into core | Lint by convention: core never imports `features/openspec`; review on landing |
| A parallel `copilot-backend` branch changes session/preset code | Keep the hooks small (§4.1); rebase early |
| The legacy tool removal later loses Jira auto-propose | Documented in §5; the legacy tool keeps it until a replacement exists |

---

## 7. Out of scope

- Removing the workspace from the legacy tool (future work; needs this feature at parity plus a Jira answer).
- Multi-root/monorepo detection (`openspec/` below the scope root).
- `openspec store` registration management UI and `workset`.
- Editing `schema.yaml` from the UI.
