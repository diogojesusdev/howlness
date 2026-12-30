# howlness — implementation plan

**A desktop harness for coding agents, built on [PI](https://github.com/earendil-works/pi), starting with OpenRouter.**

Status: v1.1, decisions closed (2026-12-08) · ready for the M0 spike
Companion doc: [GAP-ANALYSIS.md](GAP-ANALYSIS.md) (Copilot CLI → PI, feature by feature)

---

## 1. Decisions already taken

| # | Decision | Value |
|---|---|---|
| D1 | Project home | `projects\howlness`, own git repo |
| D2 | Engine integration | PI **SDK in-process**, pinned npm version, behind a thin adapter; our behaviour lives in PI extensions + custom tools |
| D3 | UI stack | **Vite + Svelte 5 + TypeScript** SPA |
| D4 | Shell / distribution | ~~Tauri 2~~ → **Electron desktop app** (Windows first, revised 2026-12-09: [ELECTRON-MIGRATION.md](ELECTRON-MIGRATION.md)), supervising the Node engine as a child process |
| D5 | Providers | **OpenRouter (PI) is the default; DeepSeek is a second in-process PI provider (its own backend and key); an optional GitHub Copilot CLI backend is selected in Settings** (revisited 2026-12-08, see [COPILOT-BACKEND.md](COPILOT-BACKEND.md); DeepSeek added 2026-12-17 on the same PI loop) |
| D6 | Credentials | OS-encrypted key file via Electron `safeStorage` (was Windows Credential Manager under Tauri; revised 2026-12-09) |
| D7 | Feature scope | Every Workspace-tab capability **except Jira and Figma**; **PR Reviews included** |
| D8 | Engine changes expected | prompts, tools, providers, agent loop/compaction/retries, session storage → adapter seams + a documented local-package path to a patched PI |
| D9 | Node runtime | ~~Node ≥ 22.19 required on the machine~~ → the engine runs on **Electron's own Node** (`ELECTRON_RUN_AS_NODE`), in development and installed; Node ≥ 22.19 is only needed to develop and test (revised 2026-12-09) |
| D10 | Attachments | **Images + documents (PDF/Word/Excel/PowerPoint) + text files in 1.0** |

Non-goals for 1.0: Jira, Figma, PBI workflows, multi-user/remote access, cloud sync, Linux/macOS installers (code stays portable, packaging comes later), Copilot login (delegated to the Copilot CLI itself; howlness never stores the token).

---

## 2. What we are building

A single-window desktop app that runs many long-lived coding-agent sessions:

- **Scopes** — repos and folders in a left rail, each with its own sessions, git state and source control.
- **Chat** — streaming markdown/thinking, tool cards with diffs, images, attachments, quotes, steering while it runs, stop/resend, fork.
- **Questions & approvals** — the agent asks with choice cards; tool calls can be gated with allow-once/always/deny instead of "everything is allowed".
- **Presets** — user-editable agent definitions (model, thinking level, system prompt, tool allowlist, skills), e.g. the ported `code-reviewer` and `developer` agents.
- **Sub-agents & sessions** — child sessions drawn as cards with metrics; any session can start/message/rename/archive
  other sessions of its scope with a chosen preset and skills, and the Workspace Master preset is that capability plus a
  delegation-first prompt.
- **Project runner** — ▶ Run / ■ Stop works out how to run a project and keeps it running.
- **Artifacts & source control** — file browser/editor, branch/worktree state, PR chips, commit-and-push handoffs, review-comment triage.
- **PR Reviews** — review other people's pull requests: single or complex (two reviewers + judge), findings, diff, drafted comments posted as one review, addressed checks.
- **Cost** — real USD per session/scope from OpenRouter pricing, instead of Copilot credits.
- **Hackability** — new tools, presets, providers and panels are added by dropping a module, without touching the app shell.

---

## 3. Architecture

### 3.1 Processes

```
┌───────────────────────────── Tauri 2 (Rust) ─────────────────────────────┐
│  window · tray · notifications · file dialogs · updater · secret store   │
│                                                                          │
│   spawns and supervises ────────────────┐                                │
│   `node <resources>/engine/main.mjs`     │  initialisation: invoke         │
│   (env: token, port, data dir,           │  engine_info() → {port, token} │
│    OPENROUTER_API_KEY from keychain)     │                                │
│   preflight: Node found and ≥ 22.19      │                                │
│                                          ▼                                │
│  ┌──────────── WebView: Svelte 5 + Vite SPA ────────────┐                │
│  │  chat · scopes · sessions · source control · settings │                │
│  └───────────────┬───────────────────────────────────────┘                │
└──────────────────┼────────────────────────────────────────────────────────┘
                   │ HTTP (REST) + WebSocket, 127.0.0.1, bearer token
                   ▼
┌────────────── howlness-engine (system Node ≥ 22.19, D9) ─────────────────┐
│  HTTP/WS API · run queue · event hub                                     │
│  ├─ scopes: repo/folder registry, app-owned clones, worktrees, hooks      │
│  ├─ git/GitHub: git CLI, gh CLI, PR status                              │
│  ├─ features: ask_user, permissions, subagents, Workspace Master, presets,   │
│  │            skills, cost ledger, memory, notifications                │
│  └─ pi/  ← adapter: the only place that imports @earendil-works/*        │
│           createAgentSession · SessionManager · ModelRuntime ·           │
│           ResourceLoader · custom tools · event normaliser                │
└──────────────────────────────────────────────────────────────────────────┘
```

The engine is a **long-lived** Node process: PI sessions are in-process objects, not one process per turn (Copilot's model). That is what makes steering, fork, approvals and real questions possible.

### 3.2 Why this shape

- **SDK over CLI/RPC**: typed events, in-process tool gating, blocking questions, child sessions for sub-agents. RPC would force us to reimplement dialogs over a JSON protocol for no benefit in a Node-only product.
- **Separate engine process, not in Rust**: PI is TypeScript/Node; keeping it out of the Tauri core keeps the Rust shell thin and lets the engine run headless in tests and in the browser during development.
- **Adapter directory**: all PI imports are confined to `apps/engine/src/pi/`. A PI minor with breaking changes touches one directory plus a conformance test, not the product.

### 3.3 Transport & protocol

- `GET http://127.0.0.1:<port>/api/...` for queries and commands; `ws://127.0.0.1:<port>/events` for the live stream.
- Port: chosen by the OS (port 0) and reported by `engine_info()`; dev mode uses `VITE_ENGINE_URL`.
- Auth: random 32-byte token per launch, passed by Tauri as an env var to the engine and to the SPA via `invoke`; every request needs `Authorization: Bearer`. Engine binds loopback only; CORS allowlist is exactly the Tauri origins plus `http://localhost:5173` in dev.
- Each WS event carries `{ sessionId, seq }`; the hub keeps a 5 000-event ring buffer per session and replays from `?after=seq`, so a reloaded window never loses a turn.

### 3.4 Data on disk (`%APPDATA%\howlness`)

| Path | Content |
|---|---|
| `settings.json` | providers (OpenRouter only), hosts, limits, defaults, presets |
| `scopes.json` | repos/folders, labels, order |
| `sessions/index.json` | scope ↔ session mapping, title, branch, worktree, temporary/Workspace Master/archived flags, preset, model, cost |
| `sessions/pi/<id>.jsonl` | **PI's own session file** (source of truth for the transcript) |
| `sessions/<id>.meta.json` | app-side session metadata (questions, approvals, run ids) |
| `repos/clones/<host>/<owner>/<name>` | app-owned clones (never the user's checkout) |
| `repos/harness/<owner>-<name>/<slug>` | per-session worktrees |
| `runs/<scope>/profile.json`, `run.json`, `app.log` | project runner state |
| `artifacts/`, `secrets.json` (names only) | attachment/image store, secret registry |
| `ledger.json` | USD cost per session/model/scope |
| `logs/engine.log`, `logs/pi/*.log` | diagnostics |

No SQLite and **no native Node modules** in the engine: JSON + atomic writes (write-temp-then-rename), with a repository interface so a DB can replace it later. The engine ships as built JS + a pruned production `node_modules`; only **Node itself** comes from the machine (D9).

### 3.5 Node discovery & preflight (D9)

Windows GUI apps do not reliably inherit the shell's `PATH`, so the Rust shell resolves Node in this order:

1. `HOWLNESS_NODE` env var, then a settings override (a path chosen in the setup screen).
2. Standard locations: `%ProgramFiles%\nodejs\node.exe`, `%LOCALAPPDATA%\Programs\nodejs\node.exe`, nvm-windows / fnm / volta roots.
3. `where node` as a last resort.

Then it runs `node --version` and requires **≥ 22.19.0** (semver compare, not string compare). Failure shows a blocking setup screen with the exact requirement, a copyable `winget install OpenJS.NodeJS.LTS` command, a download link, and a "check again" button — never a half-started engine. The resolved path and version are logged and shown in Settings → About. Bundling a runtime later is a packaging-only change behind the same resolver.

---

## 4. The PI integration layer

### 4.1 Session factory

```ts
// apps/engine/src/pi/session.ts (shape, not final API)
const resourceLoader = new DefaultResourceLoader({
  cwd,
  noExtensions: true,                       // no project .pi/extensions unless trusted
  extensionFactories: [permissions, promptComposition, cost], // our hooks
  additionalSkillPaths: [...],
});

const { session } = await createAgentSession({
  cwd,
  model,                       // resolved from ModelRuntime (openrouter/*)
  thinkingLevel,               // off | minimal | low | medium | high | xhigh | max
  sessionManager,              // file-backed under sessions/pi, or in-memory for sub-agents
  resourceLoader,              // our skills, prompt templates, context files
  customTools: [askUser, task, suggestNextSteps, linkSessions, workspaceMasterTools],
});
session.bindExtensions();      // required after adding MCP factories
session.subscribe(normalise);
```

- `AgentSessionRuntime` (`newSession`, `switchSession`, `fork`, `importFromJsonl`) backs the session menu.
- `SessionManager` is authoritative — we never assign `session.agent.state.messages`.
- Steering uses `session.steer()`; queued messages use `session.followUp()`; `abort()` + `waitForIdle()` drive Stop.
- Compaction: default threshold, per-preset override through `DEFAULT_COMPACTION_SETTINGS`, `session_before_compact` used to inject our summary instructions.
- Usage: every `message_update.usage` / `message_end.message.usage` (input, output, cacheRead, cacheWrite, `cost.*`) feeds the ledger; sub-agent sessions are separate rows.

### 4.2 What each PI seam is used for

| Seam | Used for |
|---|---|
| `createAgentSession` options | model, thinking, cwd, tools, presets, in-memory sub-agents |
| `customTools` | `ask_user`, `task` (sub-agent), `suggest_next_steps`, `link_sessions`, Workspace Master tools |
| `extensionFactories` + hooks | `tool_call` gate (permissions), `before_agent_start` (system prompt composition), `context` (Workspace Master digest), `tool_execution_*` (cards/metrics), `session_before_compact`, `agent_settled` (idle + notifications) |
| `ResourceLoader` | our bundled skills, project `.pi/skills`/`.agents/skills`, `AGENTS.md` discovery |
| `SessionManager` | persistence, resume, fork, raw JSONL read for the chat view |
| `ModelRuntime` / `ModelRegistry` | OpenRouter-only model list with prices/context, `setModel`/`setThinkingLevel` |
| `pi.registerProvider` | future providers; v1 uses PI's built-in `openrouter` provider unchanged |
| `pi.appendEntry` | questions/approvals/decisions persisted into the session (survives resume) |
| `pi.appendUsage` | sub-agent usage roll-up (plus our ledger) |

### 4.3 Version policy

- Pin `@earendil-works/pi-coding-agent` **exactly** (start at `1.8.0`); no carets. PI ships breaking changes in minors.
- `apps/engine/src/pi/` is the only importer, with `pi-conformance.test.ts` asserting every event shape we consume.
- Upgrade cadence: monthly, or when a needed feature lands. Budget half a day per bump; run the conformance + fake-provider E2E suites.
- If the engine loop itself must change (D8): use PI's documented **local packages** flow — a pinned PI checkout plus `scripts/use-local-packages.mjs --consumer apps/engine --package @earendil-works/pi-coding-agent` — so we patch PI source without forking the app. This is the escape hatch, not the default.

### 4.4 Trust model (important)

PI loads project-local extensions from `.pi/extensions` after project trust, and extensions run with full user permissions. howlness will:

1. Load **only bundled extensions and tools** by default (`noExtensions` + explicit `extensionFactories`); a custom `ResourceLoader` for skills/prompts only.
2. Require an explicit, per-scope opt-in ("Trust project extensions") before loading `.pi/extensions`, with a warning dialog.
3. Never load MCP servers from project config without the same opt-in.
4. Treat tool gating as **best effort inside the process**: a malicious extension cannot be sandboxed. Real isolation (container/VM) is documented as out of scope for 1.0.

---

## 5. Feature ownership

| Capability | Engine | UI | Tauri/Rust |
|---|---|---|---|
| Sessions, prompts, steering, fork, compaction | PI + adapter | chat, session list | — |
| Permissions/approvals | `tool_call` gate + policy | approval cards, policy editor | — |
| Questions | `ask_user` tool (blocks the turn) | question cards | notifications |
| Presets/agents | factory options + prompt composition | preset editor | — |
| Skills | resource loader, `/skill:name` | skill picker | — |
| Models/cost | ModelRuntime, ledger | pickers, metrics line | — |
| Sub-agents | child sessions, caps, usage | cards, badges | — |
| Workspace Master | tools + digest | Workspace Master card, launched list | — |
| Scopes/clones/worktrees | registry, git, hooks | rails, chips | folder picker |
| Source control | git/`gh` polling, prompts | chips, PR panel | open external |
| Run/Stop | profile/run.json, process supervisor | run control | — |
| Artifacts | file APIs, edit + dirty | tree, editor, diff | — |
| PR Reviews | review runs, findings, posting | review rail, diff, comments | — |
| Notifications | events + presence | in-app feed | OS notifications, tray |
| Secrets | registry, env injection, redaction | secret button, paste guard | app data folder (owner-only file) |

---

## 6. Security

- Loopback + bearer token; no remote bind. Token never logged.
- API key never on disk from the engine: Rust reads it from Credential Manager and passes `OPENROUTER_API_KEY` in the child's env. Changing it restarts the engine (sessions reload from disk).
- Path sandbox on every file endpoint: resolved real path must stay inside the scope's root (clone, worktree, folder) or the app data dir; deny list for `.env`, `.git/config`, key material.
- Secret redaction on all engine → UI text and on the session timeline written to disk (values from the secret registry). The values themselves live in `<data>/secrets.json`, outside every repo, and are put in the engine's environment so sessions use them as `$NAME`.
- Push guard: generated `pre-push` hook in app-owned clones — own branch only, never `--force`, never a delete (a default branch is not special, so `land` may push `main`).
- Prompt-level rules ported from legacy-workstation (secrets handling, never push default branch, never commit secrets).

---

## 7. Cost model

- Unit: **USD estimate**, from the model catalog price × tokens (`cost.*` in PI usage) plus explicit `appendUsage` rows for sub-agents.
- OpenRouter returns authoritative generation cost; where available we reconcile per turn and mark the line "estimated" vs "reported".
- UI: per-session metrics line (context %, tokens, `$`), per-scope header total, ledger view in Settings, per-model breakdown.
- Optional budget guard: warn/stop at a per-session or per-day cap (config; default off).

---

## 8. Hackability — how changes are made

Everything below is a local change with no shell edits:

**Add a tool** → `apps/engine/src/features/<feature>/tool.ts` using `defineTool` + register in the feature manifest. It appears in the session automatically.

**Add a preset** → `settings.json` (or the Presets editor): `{ name, model, thinking, systemPromptAppend, tools, skills, subagentDefault }`.

**Add a provider** → `apps/engine/src/providers/<name>.ts` with `registerProvider` (or a `models.json`-style baseUrl override for OpenAI-compatible endpoints) + one entry in the provider allowlist; the UI picker is data-driven. v1 ships `openrouter` only, the list is a config array.

**Change prompt composition** → `apps/engine/src/features/prompt/` (writing style, rich blocks, ask guidance, place note, secrets policy) — composed per session, per preset, per run.

**Change engine behaviour** → PI hooks first (`session_before_compact`, `context`, `tool_call`, `agent_settled`); if not reachable, the local-package patch flow (§4.3).

**Add a panel** → Svelte route + component in `apps/desktop/src/lib/panels/`, registered in a manifest; engine side gets an API module if needed.

---

## 9. Repo layout & tooling

```
howlness/
  pnpm-workspace.yaml
  package.json                    # scripts: dev, build, test, lint, tauri
  apps/
    desktop/
      src-tauri/                  # Rust: window, tray, notifier, engine supervisor, keyring, updater
      src/                        # Svelte 5 SPA
        lib/api/ ws/ stores/ components/ panels/ routes/
      index.html  vite.config.ts
    engine/
      src/
        main.ts  config.ts  http/  ws/  queue/
        pi/                       # adapter (only importer of @earendil-works/*)
        features/                 # ask, permissions, subagents, Workspace Master, presets, cost, notifications
        scopes/  git/  runs/  store/  providers/
      test/                       # vitest
  packages/
    protocol/                     # shared types + zod schemas (EngineEvent, DTOs)
    pi-ext/                       # reusable PI extensions (hooks, tools) shared by engine + tests
  docs/
    PLAN.md  GAP-ANALYSIS.md  SPIKE.md  ADR/
```

Tooling: pnpm workspaces, TypeScript strict, ESLint + Prettier, Vitest, Playwright (SPA against a real engine), `tsup`/`esbuild` for the engine bundle, `cargo` only in `src-tauri`.

Testing strategy:
- **Fake provider**: PI lets an extension register a provider with a scripted `streamSimple`; we ship a deterministic fake model so tool loops, questions, approvals, sub-agents and errors are tested offline.
- Conformance tests around the adapter event mapping; golden JSONL fixtures from real OpenRouter runs (sanitised).
- UI: component tests + a Playwright smoke suite (new session → streamed answer → tool card → question → answer).
- Git/worktree logic: temporary repos in tests, same patterns as legacy-workstation's tests.

---

## 10. Milestones

Estimates assume one senior developer, full-time, learning PI as they go.

### M0 — Spike (4–5 days) → `docs/SPIKE.md`

Prove the eight unknowns before committing to the architecture:

1. In-process session with OpenRouter (`OPENROUTER_API_KEY`), streaming text + tools.
2. Blocking `ask_user` tool, survives UI disconnect (timeout/abort path).
3. `tool_call` gate blocks a call and the model sees the reason.
4. Child session as a sub-agent: stream to parent UI, final text back, usage roll-up, depth cap.
5. Session dir control, resume by id, fork.
6. Per-message skill selection and preset system-prompt/tool allowlist.
7. Per-message cost fields with OpenRouter; whether actual cost is available.
8. Tauri spawns the engine with the resolved **system Node** (preflight ≥ 22.19), readiness handshake, token, OS notification, keychain → env.

**DoD**: all eight proven or an explicit workaround documented, plus a skeleton repo that builds.

### M1 — Chat core (≈3 weeks) → release 0.1 without git

Sessions (new/resume/fork/rename/archive/delete), timeline UI, streaming markdown + code + mermaid, tool cards (summary line + expand), thinking, stop, steer/follow-up, retry, error banners, attachments (images + text files), model/thinking/skill pickers, preset editor, metrics line, cost ledger, session cards and ordering.

**DoD**: parity on chat/session behaviours in the checklist (§11.1–11.4); fake-provider E2E for a full tool loop, a question and an abort.

### M2 — Scopes, worktrees, source control (≈2 weeks) → release 0.1

Repos/folders, app-owned clones + fetch, worktrees with branch naming and guards, pre-push hook, scope rail with status dots/reorder/search, source-control sub-tab with branch/ahead/behind/PR chips, commit-and-push handoff prompts, worktree removal safety, host detection via `gh`.

**DoD**: can add a repo, start two isolated sessions, commit and push one branch through the agent, remove a clean worktree, and be refused on a dirty one.

### M3 — Interactive layer (≈2 weeks) → release 0.2

Question cards (recommended first, freeform, dismiss-and-stop, attachments), approval cards with per-session/preset policy (allow once/session/always, deny with reason), policy editor, suggest-next-steps buttons, session links, quotes, secret guard + registry, desktop notifications + presence + tray counts, "needs you" aggregation.

**Documents (D10)**: an extractor module so PDF, Word, Excel and PowerPoint attachments become model-readable text — `pdf` → page text (page cap), `.docx` → Markdown via mammoth, `.xlsx` → one Markdown table per sheet (cell/row cap), `.pptx` → slide text — with per-file size limits (25 MB, 10 per message), an attachment preview chip, and the raw file still visible to the agent by path. Pure-JS libraries only; extraction runs in the engine, never in the webview.

**DoD**: a session that asks three questions and one destructive tool call completes without touching the UI twice for the same answer; policy persists across resume; a PDF, a `.docx`, an `.xlsx` and a `.pptx` are each summarised correctly in one turn.

### M4 — Orchestration & sub-agents (≈2 weeks) → release 0.2

`task` sub-agents as cards with live tool/elapsed/tokens, concurrency and depth caps, read-only variants, reviewer/developer presets; every session coordinating the others (`start_session` with preset and skills, `message_session`, `rename_session`, `archive_sessions`, `list_sessions`, `link_sessions`), with a digest for the coordinating preset, launched-sessions list and limits.

**DoD**: an ordinary session starts a worktree session with a chosen preset, messages a running one, links both, and the UI reflects every state change live.

### M5 — Run/Stop, artifacts, PR Reviews (≈3 weeks) → release 1.0

Project runner (profile/run.json/app.log, detached start, deterministic stop, starting/running/exited states, temporary sessions); artifacts browser + markdown editor + diffs; PR Reviews: add by link, diff, single or complex (two reviewers + judge), findings cards, drafted comments posted as one review, posted list, addressed checks.

**DoD**: run a real project from the app and stop it deterministically; complete one PR review end to end including a posted review.

### M6 — Package & harden (≈2 weeks) → 1.0 installers

Engine packaging (**built engine + pruned production `node_modules` + wasm assets as Tauri resources**, no bundled Node — D9), Node preflight UI, NSIS/MSI installer, tray + autostart, updater, crash recovery (resume interrupted sessions on launch), diagnostics bundle, performance pass (event batching, virtualised chat), security review, PI upgrade runbook, docs.

**DoD**: clean Windows VM with only Node 22 LTS installed → install → first session → upgrade to a new engine version without losing sessions; a VM **without** Node shows the setup screen and never crashes.

Release cuts: **0.1** = M1+M2 · **0.2** = M3+M4 · **1.0** = M5+M6. Roughly 15 weeks end to end; M5 can start in parallel with M4 by a second person.

---

## 11. Parity checklist (scope from D7)

Legend: **P1** M1 · **P2** M2 · **P3** M3 · **P4** M4 · **P5** M5.

### 11.1 Page shell
- [ ] three-column layout, collapsible rails with counts (P1)
- [ ] scope routes, tabs (Sessions / Source control), remembered open session and drafts (P1/P2)
- [ ] empty/loading/error states (P1)

### 11.2 Scopes
- [ ] add folder / repo (+Quick) (P2)
- [ ] rename, reorder (drag + menu), search, remove (P2)
- [ ] open in Explorer / VS Code / GitHub (P2)
- [ ] status dots: waiting, running, sub-agents (P2)
- [ ] header path, clone path, git summary chips (P2)
- [ ] import from the Copilot desktop app — **dropped** (no Copilot dependency)

### 11.3 Sessions
- [ ] new session draft with prompt + worktree toggle + branch preview (P1/P2)
- [ ] resume by continuing; resume an interrupted run (P1)
- [ ] fork/clone a session (P1 — new capability)
- [ ] rename, archive/restore, delete, clear (P1)
- [ ] temporary sessions in their own group (P5)
- [ ] Workspace Master card, launched sessions, work sessions, archived view (P4/P1) — launched sessions done (OPENSPEC-PLAN 5.9): a list under the Workspace Master's chat header, nested rows and a "waiting for" badge in the rail
- [ ] session auto-selection and stickiness (P1)
- [ ] "show/hide in Copilot app" — **dropped** (not applicable)

### 11.4 Chat
- [ ] streaming text + thinking, live "what it's doing now", elapsed, Stop (P1)
- [ ] markdown, code fences, tables, mermaid, images (P1)
- [x] tool call summary + expandable calls (P1; one view of chapters instead of a verbose toggle, ADR-0067)
- [ ] MCP calls line (P1, when MCP lands)
- [x] tool images with lightbox (P3) — PI, MCP (image blocks and image resources) and Copilot ACP tool results; click opens full screen (OPENSPEC-PLAN 5.7)
- [ ] sub-agent cards + badges (P4)
- [ ] question cards (P3)
- [ ] approval cards (P3 — new capability)
- [ ] steering/queued messages (P1 — better than today)
- [x] cancelled message → edit and resend / delete, retract note (P1)
- [x] retry after failure (P1)
- [x] quotes from the thread (P3)
- [ ] prompt rail / jump to latest (P1)
- [x] attachments: images + text (P1); PDF/Word/Excel/PowerPoint extraction (P3) — `attachments.ts` (pdfjs, mammoth, xlsx, pptx XML)
- [x] secret guard (P3)
- [x] Workspace Master/app message markers (P4) — "from Workspace Master" / "from howlness" on the bubble; the app's child-finished reports start with `howlness:` (§13 C3)
- [x] session links as buttons (P4) — `link_sessions` (PI sessions; no ACP equivalent)
- [x] suggested next steps as buttons (P3) — `suggest_next_steps`: here / new session / open link
- [x] typed next-step actions and rich related-session cards — see [NEXT-ACTIONS.md](NEXT-ACTIONS.md)
- [x] rich markdown chips — PR, Jira and OpenSpec task chips with hover cards (`lib/chips.ts`, `RefHover.svelte`); Figma stays a generic link
- [x] metrics line: context %, tokens, cost, compactions, skills (P1) — context used/window, in/out, cache, USD (Copilot: tokens), compactions, skills used
- [x] error banner + retry (P1)
- [x] rich blocks (`howl-code`, `howl-tasks`, `howl-details`, `howl-diff`, `howl-tabs`) (P1, optional but cheap parity)
- [x] `mermaid` diagrams, interactive: a drawn block opens in a viewer with wheel zoom, drag pan, fit and copy-source (`DiagramViewer.svelte`, `diagramZoom.ts`); the rich-rendering guidance tells chat agents when to draw one

### 11.5 Source control
- [x] clone/worktree list with chips and next action (P2) — next action is the legacy tool's `nextAction` (commit → publish → push → pull → PR → checks → review → merge)
- [ ] branch, unpublished, ahead/behind, in sync, uncommitted, PR, closed PR, no PR, CI/conflicts (P2)
- [x] rewrite PR description button (P2) — replaces the legacy tool's commit-and-push `shipRequest`: always a new session on the bundled `pr-description` skill, never a commit or push; off with a reason on a default branch or with no open PR; uncommitted or unpushed work only shows as a warning (tooltip, warning icon and the session's prompt)
- [x] remove worktree with safety check (P2) — refuses uncommitted files and commits on no remote branch (the legacy tool's rule), and while the session runs; archiving offers it; folder-scope worktrees too
- [x] PR comment triage + reply/resolve + handoff (P5) — review comments of a checkout's PR; triage in a session with `pr-comment-triage`; reply, resolve, hand off, edit prompt first, discuss
- Review comments use compact, independently collapsible rows; each fold is remembered per checkout and PR. File colours match Files, and inline highlighted hunks reuse the OpenSpec comments viewer. AI assistance distinguishes read-only analysis, immediate code-fix requests, and prompts prepared for the user to send. Reply and Resolve remain explicit GitHub actions.

### 11.6 Run/Stop
- [ ] draft prompt, temporary session, profile/run.json/app.log (P5)
- [ ] starting/running/exited states, URL link, chat button (P5)
- [ ] deterministic stop (command → pid tree), one run per scope (P5)

### 11.7 Workspace Master
- [ ] one per scope, canned openers (P4)
- [ ] knowledge of sessions, branches, git, PRs via digest (P4)
- [x] start/message/rename/archive/link tools with limits (P4) — the legacy tool's limits and refusals (§13 C1–C2), child-finished reports for every Workspace Master (C3)
- [x] launched list, back-to-workspace-master, clear (P4) — launched list and "Orchestrating… waiting for" (C4), rail nesting (C5), Back also from a messaged session; the legacy tool's "clear" is not ported: archive the Workspace Master and start a new one

### 11.8 Models, presets, skills, auth
- [ ] OpenRouter model list with prices/context (P1)
- [ ] thinking level per model (P1)
- [ ] context handling: compaction threshold + visible budget (P1)
- [ ] presets/agents incl. code reviewer and developer (P1/M4)
- [ ] skills: bundled + project, multi-select (P1)
- [ ] key entry in Settings with OS keychain + test connection (P1)
- [ ] credit/quota display: OpenRouter credits + USD ledger (P1)

### 11.9 Usage, notifications, misc
- [ ] USD per session/scope, ledger (P1)
- [ ] desktop notification on question/finish, suppressed for the focused session (P3)
- [ ] interrupted-session notice at launch (P1)
- [ ] tray icon + counts (P3)
- [ ] no Automations coupling (by design); OpenSpec lives in `features/openspec` and core code never depends on it ([OPENSPEC-DESIGN.md](OPENSPEC-DESIGN.md))

### 11.10 PR Reviews (D7)
- [ ] add a PR by link; list with review badges (P5)
- [ ] diff from GitHub, findings under lines (P5)
- [ ] single or complex (two reviewers + judge) with model/effort setup (P5)
- [ ] review files live, Markdown + findings views (P5)
- [ ] draft comments, submit as one review with event + summary confirmation (P5)
- [x] posted list, addressed checks, on-GitHub threads (P5) — plus stop, run history with interrupted runs, and a new-commit confirmation before submit
- [x] no writes to the repo when reviewing (P5) — prompt only since the read-only scope was removed, see §13 R1

---

## 12. Risks

| Risk | Impact | Mitigation |
|---|---|---|
| PI breaks APIs in a minor | adapter + UI break | exact pin, adapter isolation, conformance tests, monthly bump with a half-day budget, local-package patch path |
| Permission gate is advisory only (in-process) | false sense of safety | fail-closed policy, deny lists for secrets/`.git`/push, explicit trust dialog, containerisation documented as the only real sandbox |
| Sub-agents multiply cost/latency | surprise bills | concurrency/depth caps, `$` cap per run (optional), ledger visibility, prompt guidance |
| Tauri + engine packaging (AV false positives, size) | install friction | code-sign, engine pure-JS (no native modules), resources-only install, test on a clean VM in M0 |
| Node missing or too old on the user's machine (D9) | app cannot start | preflight with known-location probing (GUI apps miss `PATH`), clear setup screen, `winget` command, settings override, version shown in About |
| Model registry refresh slow with many providers | UI stalls | restrict the runtime to OpenRouter models only (also a product decision) |
| Session/ModelRuntime lifecycle bug after dispose | stale context | one `ModelRuntime` per engine, dispose order rule, regression test in M0 |
| Compaction cost with cold cache | expensive long chats | expose compaction threshold/auto-compaction, show a notice when it fires, keep summaries cheap |
| OpenRouter rate limits / outages | failed turns | queue with backoff, PI auto-retry surfaced in UI, clear error states |
| PI session format changes (v3 → v4) | history unreadable | adapter reads through `SessionManager`; keep raw files; migration test on upgrade |

---

## 13. Decisions log

> The decisions in force are indexed as ADRs in [adr/README.md](adr/README.md); this log stays as history (the
> original entries, with their dates and ids that the ADRs cite).

Closed (from the review round):

| # | Question | Decision |
|---|---|---|
| O1 | Node runtime | **Require Node ≥ 22.19 on the machine**; no bundling (D9); preflight + setup screen; bundling stays a packaging-only option later |
| O2 | Platforms | **Windows-first**, portable code; macOS/Linux packaging after 1.0 |
| O3 | PR Reviews timing | **Stays in 1.0 (M5)** |
| O4 | Name | **`howlness`**, package scope `@howlness/*` |
| O5 | Default session location | **App's clone by default, worktree opt-in** |
| O6 | Attachments | **Images + documents + text in 1.0** (D10); document extraction lands in M3 |

Still open (recommendations in brackets):

| # | Question | Recommendation |
|---|---|---|
| O7 | MCP servers in 1.0? | Yes, but late (M3/M5); GitHub first via `gh` CLI, MCP only where it adds value |
| O8 | Root `README.md` at the project root linking these docs? | Yes, a short one, created with the skeleton |

PR Reviews parity (OPENSPEC-PLAN.md 5.10–5.14), decided while the user was away:

| # | Question | Decision |
|---|---|---|
| R1 | How is "read-only reviewer" enforced? | It is not, since the read-only scope was removed (the user's decision). A `readOnlyDenial` gate in `policy.ts` used to run before the approval policy in both the PI `tool_call` hook and the Copilot ACP permission handler for every `kind: 'review'` session: file tools outside the session's own output folder, git commands that changed the repo, `gh` writes, sending HTTP requests, package installs, writing MCP tools, spawning sessions and `task` without `read_only: true` were refused, no approval mode lifted it, and Copilot's "allow always" was downgraded to "allow once". It was a guardrail in the engine process, not a sandbox, and a review that needed to write could not. Reviews now run like any other session — **including `approvals: 'all'`, so a review session can write, commit and push in the repo it reviews with no card** — and the Code reviewer preset no longer excludes `edit`/`write`: its "do not edit" is an instruction in its prompt. |
| R2 | Resume of an interrupted run | Finished slots are kept; each unfinished slot gets a follow-up prompt in its existing session (or a new session when that one is gone); a complex run then runs its judge. Discard deletes the run and its files. |
| R3 | How many runs are kept | The newest 10, and always the newest completed one, so a rerun never loses the last review (the legacy tool's rule). |
| R4 | New-commit check | A draft remembers the head it was written on (the last completed run's head, else the known head). Submit reads the head first; when drafts are older the engine refuses with 409 unless `force`, and the UI asks before sending `force`. Drafts on lines outside the diff go into the review text (the legacy tool's rule); the review is posted with `commit_id` = current head. |
| R5 | Addressed checks | A read-only `code-reviewer` session writes `addressed.json` (addressed / partial / not-addressed / unclear + evidence) for the posted comments and chosen GitHub threads; manual status overrides per comment or thread. Unlike the legacy tool it runs in the scope's folder, not a detached checkout of the PR head, and reads the head through `gh`. |
| R6 | Judge preset | The judge now uses `code-reviewer` (was `default`), so every review session carries the reviewer preset and the read-only gate. |
| R7 | Tests and `gh` | `HOWLNESS_GH_STUB` points the engine at a fake `gh` script (`apps/engine/test/helpers/fake-gh.mjs`); the integration and E2E suites use it, so no test reaches GitHub. |

Harness parity (OPENSPEC-PLAN.md 5.7–5.8), decided while the user was away:

| # | Question | Decision |
|---|---|---|
| H1 | Which tool images are shown? | Only bytes already in the result: PI/MCP `image` blocks, MCP embedded `resource` blobs with an image type, and ACP `content` wrappers (Copilot). Links are never fetched, so the legacy tool's Figma asset download (`mcpImages.js`) is not ported (Figma is a non-goal). At most 6 per call, 20 MB each, stored as attachments. |
| H2 | Session metrics source | Kept the engine's own counters (usage events, ACP `usage_update`, compaction events) instead of porting the legacy tool's `events.jsonl` reader (`sessionMetrics.js`), which is Copilot-CLI specific. The line adds context used/window and the skills used; the legacy tool's turns/calls/cache-hit-% are not shown. |
| H3 | Where does PR-comment triage run? | In a normal session (not the legacy tool's one-shot CLI run) in the checkout, with the builtin `pr-comment-triage` skill, launched by the worktree's session; its prompt says to triage and not to fix. The prompt lists the comments by number, place and GitHub id only; the session reads their text with `gh`, so reviewer text never enters the conversation as the user's words. Triage results are not parsed back into the tab (the legacy tool stores them per comment); the user reads them in the session. |
| H4 | Writes to GitHub from Source control | Only what the user sends: a reply (thread reply or PR conversation comment) and resolving a thread (GraphQL `resolveReviewThread`). Hand-off, edit-first and discuss prompts tell the session not to commit, push, reply or resolve. |
| H5 | Safe worktree removal | the legacy tool's rule: refuse uncommitted files, and commits of HEAD on no `origin` branch (`rev-list HEAD --not --remotes=origin`), so an unpublished branch with no commits of its own can go. Also refused while its session runs. The branch and the chat stay; the session can be read but not continued (messages answer 409). Archiving a worktree session offers removal. Folder-scope worktrees can now be removed too (only repo scopes could). |
| H6 | Rewrite the PR description | A new session on the bundled `pr-description` skill, nothing more: it never commits or pushes. Off on a default branch or with no open PR. Uncommitted or unpushed work only warns (button tooltip and warning icon, and the session is told not to describe or ship it). |
| H7 | PR of a folder scope | A folder's GitHub repository is read from its `origin` URL (https, ssh, scp forms), so folders get PR chips and comments like app clones. |

Workspace Master parity (OPENSPEC-PLAN.md 5.9), decided while the user was away:

| # | Question | Decision |
|---|---|---|
| C1 | Which limits, for whom? | the legacy tool's numbers (`askServer.js`), in `apps/engine/src/coordination.ts`: at most 3 sessions started or messaged per user message (`openspec_run_stage` counts too), 3 messages, 10 renames and 10 archived sessions per turn, 1 to 5 `link_sessions` ids. They apply to every session that uses the tools; the one-start-per-turn rule applies only to Workspace Masters, because only they hear back (a developer session may still start several background sessions in one turn). Only a turn the user asked for (`from` empty or `resend`) resets the per-request cap: the app's reports and messages from other sessions never do, so two sessions cannot keep each other going. A refused call returns the legacy tool's text as the tool result and gives its room back. The caps of 3 sessions per user message and 3 messages per turn were later removed ([ADR-0108](adr/0108-no-cap-on-sessions-started-or-messaged.md)). |
| C2 | Messaging a busy session | Refused, as in the legacy tool, not queued: a session that waits for the user's answer (the question is quoted) or an approval, one that is working, an archived one, one of another scope, and the caller itself. The queue stays for the user. `archive_sessions` refuses running or waiting sessions and lists what it did not archive; `rename_session` refuses other scopes and cuts names to 60 characters. Leaving `session_id` out names the caller: a session may rename itself when its name stops fitting the work. |
| C3 | Who hears when a session finishes? | Workspace Master sessions only (`kind: 'workspace-master'`), via a core `CoordinatorReports`: every turn of a session they launched (Phase 3's OpenSpec rule, kept) and the one turn they asked for with `message_session`. The legacy tool reported only the turn asked for; keeping one rule for both avoids two report paths. The message starts with `howlness:` and is sent `from: 'app'`; OpenSpec adds the stage, change and digest through `addReportContributor`. Work sessions that start sessions get no reports, as before. |
| C4 | The launched list | Under any Workspace Master's chat header: the sessions it started (`launchedBy`) or messaged (new `messagedBy`/`messagedAt`), the legacy tool's `orchestratedSessions` order (needs you, running, failed, rest; newest first), showing those still at work plus those of the user's last request (new `requestAt`), with "Show earlier" for the rest. Each row: state dot, name, "Waiting for your answer" / "Working…" / "Failed" / "Finished · “last message”" (new `lastResult`, the final message of the last turn on one line), time; a click opens it. Above it, while the Workspace Master is idle, "Orchestrating… waiting for …" with links; the OpenSpec chat line no longer repeats that part. |
| C5 | The rail | In an ungrouped scope, a session a Workspace Master launched is nested right under it; the Workspace Master's row has a badge with the number of sessions it waits for. OpenSpec's grouped rail is unchanged (its Workspace Master cards already lead each change). |
| C6 | Tests | The mock model runs several `[call …]` of one message one after another and ignores the `<session_state>` digest (other sessions' titles are not instructions), so a Workspace Master woken by a report does not act on a sibling's `[ask]` title. |
| C7 | Questions from a launched session | `ask_user` takes `ask`: `user` (default) or `parent`, the session that started it (`parentId` for a sub-agent, `launchedBy` for `start_session`). The question stays on the asking session with `askedOf`, and the parent hears it as an app message it answers with `answer_question`; that answer is the asking session's tool result, and the card shows who answered. A parent that cannot answer (archived, removed, waiting on an answer itself, or blocked inside a foreground `task` call) is skipped and the user is asked; `messageRefusal` and every waiting text name who holds the answer. The user is not notified for a question aimed at another session, and can still answer it in the card. Copilot sessions can answer (`answer_question` is on the MCP tool list) but cannot ask a parent. |

Session messages and automatic completion or failure reports go to a persistent inbox, not the user's editable
prompt queue. An idle target starts a turn; during a PI turn the message goes in at the next supported model
boundary. A running Copilot ACP prompt cannot receive it in flight: the engine keeps it for the next turn without
interrupting. A session message never replaces an answer to a question or approval. Delivered messages and reports
keep their sender in the chat; the user queue keeps its own count and order.

Completion notices are sent once per run. Silent plan reminders and no-op replies to automatic reports still update
the session when they end, but do not send a completion notice or use up a pending subscription to its next result.

Capabilities per workspace (Phase 5, after the capability tools):

| # | Question | Decision |
|---|---|---|
| P1 | Is a capability switch app-wide or per workspace? | Both, in two levels. **Configure** stays the app-wide default; a workspace keeps only its differences from it in `<dataDir>/capabilities/<scopeId>.json` (app-owned, never in the repository: a cloned repo must not be able to grant itself `kubectl` or `aws`). Resolution is `scope overrides ?? Configure`, keyed by the session's `scopeId` and never its folder, because a session works in a worktree. A row is `on`, `off`, or "use Configure's setting". |
| P2 | What does a workspace switch? | Skills, agents, MCP servers and CLI modes — the same set Configure switches. A CLI mode applies at the session's next command (`cliToolDenial` reads it per call); skills, agents and MCP servers bind at session start, so they apply to new sessions in that workspace. Approvals are not per workspace: they are per session and preset, and a workspace cap would silently weaken stages that rely on their mode. |
| P3 | Where does an agent's `request_capability` click land? | On the asking session's workspace, worded as such on the card; installing a program stays app-wide (a machine fact), and a session with no workspace uses Configure. Builtins are overridable per workspace (hide an always-on one, turn on one that ships off); Configure keeps its own rule for them. An MCP override never grants trust: turning a project server on trusts it first, exactly as Configure does. |
| P4 | Where does the UI put it? | A **Capabilities** tab on the workspace page, with a type tab per kind and the source sub-tabs Configure already groups by (This workspace / Your library / Copilot / Howlness). Rows only switch and reset; authoring (upload, edit, delete, install) stays in Configure, reachable from the tab. The Copilot CLI's own list stays app-wide and is shown read-only there, because howlness cannot scope a setting the CLI reads for itself. |

Leads: one Workspace Master per workspace, one Change Master per active change:

| # | Question | Decision |
|---|---|---|
| L1 | Who are the leads? | The **Workspace Master** (one per workspace, OpenSpec or not) sees the whole workspace and delegates: to a change's Change Master, or to new sessions. A **Change Master** (one per active OpenSpec change, `kind: 'workspace-master'` tagged `{ change, stage: null }`) has the same tools and handles everything inside its change; only work outside the change goes to the Workspace Master (`message_workspace_master`). The Workspace Master reaches it with `message_change_master`, and makes the change first with `openspec_new_change` when it does not exist. A lead's messages to another lead have no hop limit or guard; the Workspace Master is woken when a Change Master it messaged finishes a turn. |
| L2 | Always there | Their rows are virtual: always shown (the Workspace Master right under the workspace row, a Change Master first in its change), with no Start button. The engine makes the session on first use (the first message, delegation, or opening the row) with a get-or-create under a lock, so there are never two. Purple is the Workspace Master and teal the Change Master (`--lead-workspace-master`, `--lead-master`); gold stays for selection. An archived change that still has sessions gets an empty Change Master on reconcile (ADR-0024), and its rail group shows the card like an active change's. |
| L3 | Cannot be removed | `archive`/`remove` refuse a lead (409) even for the engine (ADR-0023): a Workspace Master or Change Master never disappears from the rail. "Clear…" keeps working: the view is cleared, or "Delete history" clears the conversation in place through `POST /api/sessions/:id/clear-history` — the same session stays, empty, keeping its place and settings, and the next message starts a fresh conversation. A Change Master whose change is archived or whose folder is gone still stays, one archived before the rule is restored when the change is reconciled, and an archived change that still has sessions gets a fresh empty Change Master when it has none (ADR-0024); its stages stay closed. |
| L4 | Migration | None. Old per-change Workspace Masters have the same shape as a Change Master, so they would become one; instead every session was deleted once after landing (workspaces kept, a backup of the sessions folder made first). |

Shell rewrite (2026-12-09), decided while the user was away; the reasoning, parity map and risks are in [ELECTRON-MIGRATION.md](ELECTRON-MIGRATION.md):

| # | Question | Decision |
|---|---|---|
| E1 | Why leave Tauri? | The Rust shell was the only part that needed a compile step, a 3 GB `target` folder and a second toolchain, for a thin supervisor, a tray and a keyring wrapper. Shell and page now share one language and one fast loop (esbuild bundles the shell in milliseconds). |
| E2 | Which runtime does the engine use? | Electron's Node, started with `ELECTRON_RUN_AS_NODE=1`, in development and installed, so the two cannot differ and nothing has to be installed. The engine clears that variable at start-up; code that spawns `process.execPath` re-adds it with `withNodeMode()`. |
| E3 | How does the shell change itself? | ~~New harness area `shell`~~ **Removed (2026)**: the app no longer restarts or relaunches itself. A shell change (`apps/desktop/electron`) takes effect when you relaunch the window yourself. |
| E4 | The API key | Encrypted with `safeStorage` into `openrouter-key.bin`; the Credential Manager entry is not migrated, so the key is entered once after upgrading. |
| E5 | Data folder | Unchanged (`%APPDATA%\com.howlness.app`), so sessions, logs and attachments carry over; Chromium's own files live in its `electron` subfolder. |

Web search (2026-12-13), after DuckDuckGo's HTML endpoint started answering "limiting automated searches" to the engine after a few queries:

| # | Question | Decision |
|---|---|---|
| W1 | Why not one engine? | Measured from this machine on 2026-12-13: DuckDuckGo (HTML and lite) answers HTTP 202 to a script, Brave 429, Mojeek a captcha, Startpage an Anubis proof-of-work page, Google a JavaScript wall, and Bing answers 200 with a full page of results that have nothing to do with the query (some not safe for work). So `web_search` is a chain (`apps/engine/src/web-search.ts`): keyed API engines first, then Startpage, Bing, DuckDuckGo, Mojeek, and Wikipedia last. Every answer must mention a word of the query or the engine counts as blocked. |
| W2 | What passes the bot checks? | A real browser. The shell owns a hidden `BrowserWindow` in an in-memory partition of its own (`web-renderer.ts`: no cookies or history of the app or the user's browsers, sandboxed, no Node, no downloads, permissions, pop-ups, images or local-network requests), loaded on demand and closed after a minute idle. Through it Startpage answers in 1–2.5 s, including its proof of work. Not the user's Chrome profile: that would hand a script their logins. |
| W3 | How does the engine reach it? | The engine is a child process with no IPC, so the shell runs a loopback HTTP bridge (`web-bridge.ts`, bearer token, Host and Origin checks, public hosts only) and passes its address and token in the engine's environment; the engine reads and deletes them at start (`web-render.ts`) so shells it starts never see the token. The window only returns HTML; the engine parses it, so parsers are unit-tested without Electron. |
| W4 | Without the shell? | The plain dev server has no bridge: engines that need a browser are skipped and the others are read over HTTP. Today that usually means Wikipedia for factual topics and a clear error otherwise. |
| W5 | Staying unblocked | One search at a time, a gap per engine, ten-minute cache, and a circuit breaker per engine: a block takes it out for 1 min doubling to 15, two plain errors for 20 s doubling to 5 min; a search that finds all engines cooling down fails at once. The error lists what was tried and tells the agent what to do instead (web_fetch on a page it can name, or say the answer is unchecked). |
| W6 | Keys | Optional: `BRAVE_SEARCH_API_KEY` or `TAVILY_API_KEY` (also from the secrets store) puts an API engine first. Search stays keyless by default. |

Sessions that belong to no workspace (2026-12-13), decided with the user:

| # | Question | Decision |
|---|---|---|
| N1 | What holds a session with no repo or folder? | The app's own private folder (`paths.scratch()`, `<dataDir>/scratch`) as one real `Scope`, marked `internal` on every read from its path: artifacts, My Notes, agent memory, terminals, cost and retro are keyed by a scope id, so they keep working. It is never a workspace the user sees or picks and never gets a Workspace Master (the route and `ensureWorkspaceMaster` refuse, 409). |
| N2 | How does the rail show it? | One section of its own inside the workspace list, titled **No workspace**, dashed and muted: the sessions with the usual rows, their archived ones and PR reviews, search and its own collapse state, and none of a workspace row's parts (lead card, change picker, totals, drag, rename). |
| N3 | What about an install whose `scopes.json` already has "Scratch"? | No migration: the scope is recognised by its path, so its tree disappears from the workspace list and its sessions (a Workspace Master one included) show in the new section. |

Agentic hooks (2026-12-14), decided with the user; full design, spike results and milestones H0–H6 in
[AGENTIC-HOOKS.md](AGENTIC-HOOKS.md):

| # | Question | Decision |
|---|---|---|
| AH1 | What are they? | User-defined prompts or commands on session triggers (tool calls, the final answer, budgets, git, schedules…) that may allow, deny, rewrite, redo or act. Howlness ships ten experimental hooks, off by default; a refusal links to where the hook is switched off ([§9.9](AGENTIC-HOOKS.md#99-as-built-2026-12-15)). |
| AH2 | Where are they kept? | `~/.howlness/customize/agentic-hooks/*.hook.md`; `~/.howlness/customize` becomes the home of agents, skills and MCP servers too (copied once from the data folder, which stays as a fallback). |
| AH3 | Failure | Fail-open: a broken or slow hook is skipped and the chat says so. |
| AH4 | Default hook model | `auto`: Claude Haiku, then Gemini Flash, then GPT mini (Copilot: Haiku, then GPT mini); effort low, 64k context, no tools, 60 s. |
| AH5 | Lighter hooks (2026-12-15, [§9](AGENTIC-HOOKS.md#9-lighter-hooks-visible-timing-an-easier-builder-design-2026-12-15)) | Run modes `inline` / `self-check` / `self-check-wait` (the session's own agent gets a reminder) / `context-check` / `oneshot` / `session`; the session waits only for hooks that can block; a `frequency` throttle. Built 2026-12-15 (§9.9). |
| AH6 | Timing and building | Hook rows show live and total time. Values are `⟦hookvar:…⟧` references in a new **Agentic hooks** menu group instead of `{{…}}`. A guided editor (mode cards, summary, lint, dry run). Agents build and review hooks with the skill; the read-only `agentic_hooks` tool and recipes are not built yet. |

## 14. Implementation status (0.1)

Built and verified in this repository (see [SPIKE.md](SPIKE.md) for the evidence):

| Area | Status |
|---|---|
| PI SDK integration (pinned 1.8.0), one adapter directory | shipped |
| Copilot CLI backend (ACP): Settings toggle + CLI status, streaming/tool cards, blocking approvals, elicitation questions (CLI 1.0.115+), stop, queue, model/effort, resume | shipped |
| Sessions: create/resume/rename/archive/delete, streaming, tool cards, thinking, stop, steering, follow-ups | shipped |
| Questions (`ask_user`, blocking) and tool approvals (once/session/always/deny, deny list) | shipped |
| Presets (Default, Code reviewer, Developer, Explorer, Workspace Master) + editor, skills, model/effort pickers | shipped |
| Capabilities: Configure (app-wide skills, agents, MCP servers, CLI modes) and a Capabilities tab per workspace that overrides it | shipped |
| Scopes (repo/folder, plus the app's own private folder for sessions with no workspace), app clones, worktrees, push guard, git state | shipped |
| Workspace Master tools (start/message/rename/archive/list/link) + digest | shipped |
| Sub-agents (`task`) as child sessions with cards and usage | shipped |
| Run/Stop (`profile.json`/`run.json`, deterministic stop) | shipped |
| Artifacts browser/editor | shipped (scope folder) |
| PR Reviews (add by link, diff, single/complex + judge, findings, drafts, submit) | shipped, first cut |
| Cost in USD, ledger per session/scope | shipped |
| Chat parity: quotes, cancelled messages (edit/delete), retry, rich `howl-*` blocks | shipped |
| Tests: unit (engine + SPA), one-engine integration flows, Playwright E2E (system Chrome, mock provider) | shipped |
| Electron shell: window, tray, notifications, engine supervisor, OS-encrypted key (replaced the Tauri shell, 2026-12-09) | shipped |
| Packaging (`npm run package`: engine bundle, page, shell, NSIS installer) | shipped; the Windows installer itself is unverified (built only as an unpacked Linux app) |
| Agentic hooks (Configure → Hooks, every trigger of [AGENTIC-HOOKS.md](AGENTIC-HOOKS.md)) and `~/.howlness/customize` | shipped |
| Lighter hooks: six run modes, wait, frequency, ten shipped hooks (off by default), live timing, per-workspace switch ([§9.9](AGENTIC-HOOKS.md#99-as-built-2026-12-15)) | shipped; Copilot and real-model paths unverified |

Deliberate deviations: Node is a prerequisite for development only (the installed app runs the engine on Electron's Node), a deterministic mock provider exists for offline
development and tests, sessions use PI's own JSONL store plus an engine-written UI timeline, and fork is available in PI
but not yet exposed in the session menu. Test runs pre-bundle the engine (`.test-tmp/engine-test.mjs`) because importing
PI through tsx costs ~10s per boot; the bundle starts in under a second.

## 15. Next actions

1. Create the repo skeleton: `pnpm` workspace, engine boot + `/api/health`, Tauri window that finds Node and spawns the engine, `packages/protocol` stub, fake provider.
2. Run M0 and write `SPIKE.md` with the eight results.
3. Freeze the protocol (`packages/protocol`) and the parity checklist above as the test plan.
4. Start M1 on the proven seams; do not build UI against unproven PI behaviour.
5. **OpenSpec (post-1.0 milestone, decided 2026-12-08):** folders that are OpenSpec stores light up an OpenSpec tab,
   stage sessions and orchestration. Design: [OPENSPEC-DESIGN.md](OPENSPEC-DESIGN.md); phases:
   [OPENSPEC-PLAN.md](OPENSPEC-PLAN.md). Jira and Figma stay non-goals.
