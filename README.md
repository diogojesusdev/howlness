# howlness

A desktop harness for coding agents, built on [PI](https://github.com/earendil-works/pi). It runs long-lived agent
sessions over OpenRouter in an Electron window, with the chat, tools, questions, approvals, sub-agents, git worktrees,
project runner and pull-request reviews you would expect from a coding agent GUI.

A session can also run on the locally installed **GitHub Copilot CLI** instead of OpenRouter — selected in
Settings — so enterprise users with a Copilot licence can use the same app. OpenRouter remains the default and
the main path; the Copilot backend runs the CLI over ACP and keeps streaming, tool cards, approval cards,
stop and resume. See [docs/COPILOT-BACKEND.md](docs/COPILOT-BACKEND.md) for the design and the honest list of
what is PI-only (mid-turn steering, the plan panel, sub-agent cards).

![howlness](docs/images/harness.png)

> **Contributing:** work happens in per-session git worktrees and lands on `main` through a verification gate.
> Read [AGENTS.md](AGENTS.md) before changing code.

## Status

Working first implementation (0.1):

- **Sessions & chat** — streaming markdown (code, tables, Mermaid), thinking, tool cards, stop, steering, follow-ups,
  quote a passage into the next message, cancelled messages you can edit-and-resend or delete, retry after an error,
  and the rich `howl-*` blocks (code, tasks, details, diff, tabs). Messages sent while the agent works join a visible
  queue (edit, reorder, remove, or *Steer* it into the running turn without stopping it; Copilot sessions, which cannot
  steer, get *Send now*, which interrupts the turn and sends it next). *Continue on another backend/model…* (session menu) starts a new
  session in the same folder from a hand-off summary of the old one, which is kept and links to it. Fork-ready session files,
  rename/archive/delete, resume after restart.
- **Backends** — OpenRouter (PI, USD) by default, or the GitHub Copilot CLI installed and signed in on the machine.
  Settings probes the CLI (installed, version, account/host, whether it supports structured questions) and switching
  only affects new sessions; each session resumes on the backend that created it. Copilot sessions stream text,
  thinking and tool cards, use the same approval cards and queue, show token/context metrics instead of inventing a
  dollar figure, and answer questions through ACP elicitation on CLI versions that support it.
- **Questions & approvals** — the agent asks through `ask_user` (choice cards), and every tool call can be gated
  (allow once / for the session / always / deny) with a deny-by-default list for dangerous commands and secret paths.
- **Agents & skills** — six built-in agents, your own Copilot-style `.agent.md` agents and `SKILL.md` skills, grouped by
  **Howlness**, **Your library** and **This folder**. Project skills load from `.github/skills`, `.claude/skills`,
  `.agents/skills` and `.pi/skills`; personal skills from the howlness library, `~/.agents/skills` and `~/.copilot/skills`.
  Install either kind from a github.com link, edit the embedded howlness versions as your own copy, and revert to the
  shipped version at any time. Per-session model, effort, context-size and skill pickers, and a skill history on each session: how
  many skills it used, and the exact moment each was picked or opened.
- **Context size** — choose a token cap up to the model maximum for PI, or Default/Long for Copilot CLI.
  The choice is saved per session and survives resume. Change it between turns; PI compacts earlier with a smaller
  cap. Copilot shows its advertised choices and reports unsupported or refused changes instead of silently ignoring them.
- **MCP servers** — local stdio and remote HTTP Model Context Protocol servers in the same `mcpServers` format as GitHub
  Copilot, grouped by **Your library** and **This folder**. Add or edit them with a form, paste an `mcpServers` block,
  test the connection and see its tools, and trust a project's `.mcp.json` before its commands run. MCP tools reach the
  agent as `mcp__server__tool` and go through the same approval gate as every other tool.
- **Configure on the Copilot backend** — when Copilot is the selected backend, Configure → Skills and MCP servers
  list everything the Copilot CLI itself knows (personal, plugin and built-in), grouped by source, and switch each one
  On or Off through `copilot skill|mcp enable|disable`. These are Copilot's own settings, so they also apply in a
  terminal, and they take effect for new sessions. Howlness's shipped items stay visible and always on, and the
  howlness library is one tab away. The CLI has no per-agent switch, so Agents are unchanged.
- **Visible plan** — for multi-step work the agent sets a goal (`set_goal`) and an ordered todo list (`todo_write`).
  The session shows the objective, its status (`active`/`done`/`blocked`) and step progress above the chat, and the
  agent redefines either as the work changes, so the end state stays in view for both of you.
- **Session artifacts** — the agent can publish a report, plan or spec (`publish_artifact`, text or a file of the folder);
  it appears in the Artifacts tab on the right of the session, where you open and read it. OpenRouter sessions only.
- **Scopes** — repos (app-owned clone) and folders, each with its own new-session button and the sessions nested under
  it (the chat fills the rest of the window); every session shows an emoji the agent picks for it and, on a second line,
  the agent driving it; a session may also rename itself when its name stops fitting the work; archived sessions fold away under each one and can be cleared in one
  click, and a selection mode deletes several of a scope's sessions at once; top-level sessions from
  **+ New** in the app's Scratch folder; drag reorder, search, rename, per-scope git state,
  optional per-session worktrees with a pre-push guard. Click the active, open workspace header to fold it without
  loading anything. Other workspace headers select and expand their workspace, even if already expanded.
  Rename from the workspace's actions menu, not by double-clicking. The cross cancels and the check confirms;
  Escape and Enter do the same. Leaving the input does not save.
  Switching back reuses recent git and OpenSpec checks and configuration reads; live changes,
  edits and explicit refreshes discard cached data. Checks and git refresh after 8-15 seconds, configuration
  after 30 seconds, and PR comments after a minute.
- **My Notes** — every repo/folder has a private notebook that only you write, in its own tab: a rich-text editor
  that saves Markdown. Sessions can read it with the `read_my_notes` tool (a preset with an explicit tool list needs
  `read_my_notes` added), are told it is background rather than instructions or a todo list, and no agent tool can edit it.
- **Memory** — every repo/folder also has an agent memory, in its own tab: a small list of compact notes (setup facts,
  conventions, what you prefer) that its sessions keep with `memory_save` / `memory_update` / `memory_delete` /
  `memory_list` and are shown when they open, so a new session starts knowing the place. Each note has a priority
  (`low`/`normal`/`high`); at most 40 fit, so saving into a full memory drops the oldest lowest-priority note, a note
  never displaces one of a higher priority, and an agent cannot delete a note while a lower-priority one exists. Agents
  are told to edit a note rather than add a near-duplicate. It lives in `<dataDir>/memory/<scopeId>.json`, never in the
  folder, and only you can add, re-prioritise or delete anything from the tab.
- **Sub-agents & sessions talking to each other** — `task` delegations as cards with their own sessions, and every
  session can start, message, list, rename and archive other sessions of its scope (choosing their preset and skills),
  name itself when its work changes, and link them. The Orchestrator preset has the same tools with a delegation-first prompt.
- **Run/Stop** — a temporary session works out how to run a project (`profile.json`, `run.json`), and Stop is
  deterministic.
- **UI testing** — agents open the running app in a headless browser, read the page as text with refs, click/type/
  assert by themselves, read console errors and failed requests, and attach screenshots to the chat.
- **Artifacts** — browse, read and edit files of the working folder, with changed-file badges.
- **PR Reviews** — add a remote pull request by link or by searching repositories on configured GitHub hosts and
  choosing an open pull request. The repository workspace is added automatically. Read the diff, run a single review or a complex one (two reviewers + judge),
  collect findings, draft line comments and post them as one review. **AI code review** opens a setup dialog that explains
  both modes and lets you choose the agent, model, effort and context size for the reviewers and judge.
  The overview shows live PR state, checks, author, assignees, commenters and approvals.
  **GitHub**, **Findings**, **Drafts** and **History** separate the work into short panels; GitHub comments load automatically,
  are searchable, and can be read one at a time with their full replies and original code context.
  **Explorer** and **VS Code** prepare a separate, detached copy of the PR head, leaving your working branch untouched.
  Finding and related-code links open the file and line at the reviewed commit, not a different local branch.
  Line comments and the summary can be edited locally; **Save draft to GitHub** creates or updates a private pending review
  you can also open on GitHub. **Submit review** is a separate, confirmed action that publishes it.
  A draft changed on GitHub is never silently overwritten: finish that edit on GitHub before continuing here.
  If a pending review is discarded externally, local drafts are kept for the next save; if submitted externally,
  published comments are removed from the drafts while unsaved edits are kept. Interrupted AI reviews without
  a result are shown as failures, not as an empty successful review.
  Runs can be stopped; the history keeps the last
  ten (runs cut short by an engine restart are marked interrupted, to resume or discard). Submitting asks first when the
  pull request has new commits since a draft was written. Each finding shows the exact code a fix would put in
  (a GitHub suggestion block, drawn as a diff against the lines it replaces) and the related code that explains it,
  with links to the commit on GitHub and to the file in VS Code. **Post** sends one comment now, in your name, after
  one confirmation (a line outside the diff becomes a general comment); **Draft** keeps the review-at-once flow. While
  the window is visible the page checks the pull request every 15 seconds: new commits are announced, and findings,
  drafts and posted comments whose lines were edited are marked "code changed" (others in a changed file "may have
  moved"). **Re-review selected / affected** runs one reviewer over only those items at the current head and lists what
  no longer applies. Posted comments keep their GitHub links and an addressed
  status (set by hand, or by an "addressed check" session that reads the current code); the review threads on GitHub
  show replies and whether later commits made them outdated. Review sessions are **read-only by policy**: they cannot
  edit the repository, run git commands that change it, push, or post to GitHub, whatever the approval mode. They follow
  the builtin `pr-review` skill; `pr-comment-triage` ships next to it for your own pull requests.
- **Cost** — USD per session and per scope from the model catalog (not credits). In an OpenSpec folder a change keeps
  the cost of its deleted sessions, and finished sessions that are no longer part of the conversation are archived
  (restore one from its change's Archived fold in the rail).
- **OpenSpec folders** — a folder with `openspec/` gets, in the Sessions tab, MAI Workstation's **OpenSpec progress**
  column, always visible beside the chat (on its right). The change is picked on the folder's card in the Workspaces rail
  (a **Change** row: open changes, archived ones, and **+ New change…**, which hands the workspace orchestrator a prompt to
  edit: there is no set-up dialog). The column shows the picked change: the step rail (Propose, Apply,
  Archive: each with its state, cost, a 💬 bubble of its answered questions and a ⋯ menu of its own actions, one
  **Next:** button), the **Checks** row (tick the checks to run
  again: ○ never run, ✓ up to date, ↻ out of date), the **Env** section (Runbook, Start all, then the Local | Feature env tabs),
  the **Code** row (per repo: its checkout, its local and feature env services, and one line about
  its pull request only when it has open comments or failing checks), the change's **Files** (each with your own reviewed tick; a file
  opens in a wide overlay where it is read and edited in place, WYSIWYG). Two page tabs
  hold the rest: **OpenSpec artifacts** (specs, validation, settings and memory of the whole `openspec/` folder) and
  **Retro** (the change's questions, decisions and corrections). The rail is grouped by
  change, after MAI Workstation's workspace:
  sessions are cards (stage tag, "1st Iteration" until named, what each does now, cost), what needs you comes first,
  one-line rows for Code review / Code quality / Open PR / SonarQube / Local env, a **Change master** card per change
  (teal) with the sessions it launched under it, and each change's earlier sessions fold under its own **Archived** list.
  The workspace's **Orchestrator** (purple, one per workspace, OpenSpec or not) sits on top of its sessions; neither lead can be
  deleted or archived, only cleared.
- **Desktop shell** — Electron window (TypeScript), tray, native notifications, the engine supervised as a child
  process on Electron's own Node, OpenRouter key encrypted with the OS (Electron `safeStorage`, DPAPI on Windows).

## Install (npm)

```powershell
npx howlness
```

Needs only Node.js 18 or newer for the launcher, no admin rights and no installer. The first run installs the app and its
Electron runtime under `%LOCALAPPDATA%\howlness`, adds a Start-menu shortcut and starts it. After that the shortcut is how
you open it. Updates are automatic: every start (and every 6 hours while it runs) the launcher looks for a newer
`howlness-app` on npm, downloads it, proves its engine boots in a throwaway folder, and a banner in the app offers
**Restart & apply**. A version that fails to start twice is rolled back and not retried.

```powershell
npx howlness update --force   # check now        npx howlness rollback    # previous version
npx howlness status           # what is installed npx howlness uninstall   # remove (--purge also removes sessions)
```

To run on the GitHub Copilot CLI only (no OpenRouter or PI backend, a smaller install), add a flag:

```powershell
npx howlness --copilot-only    # npx howlness --full goes back
```

Design and layout: [docs/DISTRIBUTION.md](docs/DISTRIBUTION.md). The launcher is `packages/launcher`; the payload is
built by `scripts/package-npm.mjs`.

## Requirements

- **Windows 10/11** (the shell is Windows-first; the engine and UI are portable).
- **Node.js 22.19 or newer** to develop and test (it runs Vite, esbuild and the suites). The installed app needs no Node:
  the engine runs on the Node that ships inside Electron.
- **An OpenRouter API key.** Settings → OpenRouter. It is encrypted with the OS (`openrouter-key.bin` in the app data
  folder, readable only by your Windows account) and passed to the engine as an environment variable; it is never
  written to a config file. The earlier Tauri build kept it in Windows Credential Manager and that copy is not read:
  enter the key once after upgrading.
- Optional: **the GitHub Copilot CLI** (`copilot`), signed in with `copilot login`, for the Copilot backend. Settings →
  Agent backend finds it (including common WinGet/npm install locations), shows the version and account, and takes a
  manual path when a GUI launch cannot see it on `PATH`. howlness never stores the Copilot token: the CLI owns its own
  login, including GitHub Enterprise Cloud hosts. A manually installed CLI older than 1.0.115 works, but asks questions
  as chat text rather than structured cards.
- Optional: **`gh`** signed in, for pull-request status and PR reviews.
- **Google Chrome or Microsoft Edge** for UI testing (the agent drives the browser you already have — nothing is
  downloaded). `HOWLNESS_BROWSER_PATH` overrides which executable is used.

## Run it

```bash
npm install

# browser development, with the deterministic mock provider (no key needed)
npm run dev:fake

# browser development against OpenRouter
set OPENROUTER_API_KEY=sk-or-...
npm run dev

# the desktop window (starts the engine itself)
npm run app          # or: npm run app:mock
```

`npm run dev` starts the engine on port 8787 and Vite on <http://localhost:1420> with a per-launch token. In the Electron
shell the main process starts the engine, reads the key and hands the page the port and token through `window.howlness`
(the preload bridge); there is no build step in development — `npm run app` bundles the shell in milliseconds.

The globe button in the desktop top bar opens the running app in your local browser. It uses the same engine and data,
and only works while howlness is running. The browser does not have the desktop's native folder picker, notifications,
or encrypted key storage. If the engine is restarted, open a fresh browser tab from the desktop app or tray. The
launch link grants access to the local engine, so do not share it.

Settings → Open howlness in selects Desktop or Browser. Changing it switches immediately and remembers the choice for
the next launch. In browser mode the engine keeps running in the system tray; switching back to Desktop leaves the
browser tab with a message because browsers do not reliably let an app close its own tab.

The mock provider (`--fake`, or `HOWLNESS_FAKE_MODEL=1`) speaks the OpenAI streaming protocol locally. Send a message
containing `[tool]` to trigger a shell tool call (and the approval card), `[ask]` to trigger an `ask_user` question, or
`[notes]` to read the scope's My Notes.
`[ui] http://localhost:3000` opens that URL in the test browser and screenshots it (the mock path used by the UI tests).

## Testing a UI without the user

Every agent that can change a UI also has the browser in which to check it. The tools are embedded in the engine, so the
agent does not have to write a throwaway Playwright script to find out that a button does nothing:

| Tool | What it does |
|---|---|
| `ui_open` | Opens the app in a headless browser. With no arguments it uses the address Howlness recorded for the running app (`run.json`), then the usual dev-server ports. `headed: true` shows the window. |
| `ui_snapshot` | The page as compact text: controls with refs (`e12`), values, checked/disabled state, headings and visible text. Cheaper and more reliable than a screenshot for reading. |
| `ui_act` | One user action by ref: click, fill, type, press, select, check/uncheck, hover, focus, scroll, goto, back, forward, reload, wait. Returns a fresh snapshot and any new console errors. |
| `ui_assert` | Waits for text, an element, a role/name or the URL, and fails loudly (with a screenshot) when it does not happen. This is the definition of "it works". |
| `ui_screenshot` | Attaches a PNG of the viewport, the full page or one element to the chat, so the user sees what the agent saw. |
| `ui_logs` | Console errors/warnings, uncaught page errors, failed requests and 4xx/5xx responses since the last read. |
| `ui_eval` | Reads app state the DOM cannot show (`localStorage`, a store) by evaluating an expression in the page. |
| `ui_close` | Closes the page; the browser process exits when idle. |

The behaviour is prompted too: the system prompt tells coding sessions to verify anything that renders instead of
asking the user to check it, and to read `ui_logs` before claiming a page works. Tool results that contain images are
stored as attachments, so the screenshots a tool takes appear in the chat card (and in `%APPDATA%` attachments).

Each session gets its own browser context, so two agents never fight over a tab; the browser closes after ten minutes of
idle time (`HOWLNESS_UI_IDLE_MS` to change). Iframes and canvases are counted but not walked — test the page that owns
them. `HOWLNESS_BROWSER_CHANNEL=msedge` forces Edge when both browsers are installed.

Desktop windows work too, through CDP: start the app with remote debugging
(`HOWLNESS_CDP_PORT=9333` for the Electron shell), then call
`ui_open({ cdp: 'http://127.0.0.1:9333' })`. The agent drives the window that is open, and `ui_close` detaches without
closing it.

## The test loop

**Desktop shortcuts.** Two are created on the desktop:

| Shortcut | Starts |
|---|---|
| `howlness (dev)` | OpenRouter (key from Settings or `OPENROUTER_API_KEY`) |
| `howlness (dev, mock)` | The deterministic mock provider — no key needed; send `[tool]` or `[ask]` to exercise approvals and questions |

Both run what `npm run app` (or `npm run app:mock`) runs, `scripts/dev-app.ps1`, in a PowerShell console that shows the
logs: it checks Node, starts Vite and the Electron window, and lets the shell start the engine. Closing the console stops
the harness. A shortcut pinned to the taskbar or the Start menu is a separate copy, so `npm run shortcut` also rebuilds
pinned copies that point at this checkout. Earlier versions ran a hidden `wscript` launcher
(`%LOCALAPPDATA%\howlness\launch.vbs`) that endpoint protection flags; `npm run shortcut` deletes it. Recreate the
shortcuts any time with:

```powershell
npm run shortcut
```

**Tray icon.** The app stays in the tray:

| Menu item | What it does |
|---|---|
| Show howlness | Brings the window back |
| Restart harness | Kills the engine, starts it again with the current code, and reloads the UI onto it (new port and token) |
| Open data folder | Opens `%APPDATA%\com.howlness.app` (sessions, logs, attachments) |
| Quit | Stops the engine and exits |

Closing the window hides it to the tray instead of quitting; the tray tooltip shows how many sessions wait for you.

**Iterating.** UI edits hot-reload through Vite. Engine edits are picked up by **tray → Restart harness** (no window
relaunch). Shell edits (`apps/desktop/electron`) are rebuilt by esbuild as you save but not applied on their own, since
that would drop a running session: start with `node scripts/dev-electron.mjs --auto-relaunch` while you work on the
shell, or quit and run `npm run app` again. The console window must stay open: closing
it stops the dev app, so use the tray's Quit when you are done.

For agent-driven UI checks, the window can be inspected over CDP:

```powershell
$env:HOWLNESS_CDP_PORT='9333'
# then either: agent-browser connect 9333
# or, from a session: ui_open({ cdp: 'http://127.0.0.1:9333' })
```

`ui_open({ cdp })` attaches the embedded test browser to that window: the agent can snapshot it, act on it and
assert against it, and `ui_close` detaches without closing it.

## Working on howlness itself

There is no special scope for changing the app, and no tools that restart it: open the checkout as an ordinary folder
scope, edit it, and let the running app pick the change up.

| Changed | Takes effect by |
|---|---|
| `apps/desktop/src` (Svelte UI) | Vite hot-reloads it |
| `apps/engine/src`, `packages/protocol/src` | **tray → Restart harness** in the desktop app, or the next `npm run dev` |
| `apps/desktop/electron` (the shell) | relaunching the window (`npm run app` again, or `dev-electron.mjs --auto-relaunch`); sessions are interrupted like a restart |

A restart interrupts whatever is working, so finish or stop the sessions you care about first. Nothing is committed or
pushed by the app: landing the change stays a normal git decision (`node scripts/worktree.mjs land <slug>`).

## Tests

```bash
npm test                 # fast unit tests + one booted engine with the mock provider (~20s)
npm run test:unit        # pure logic only: engine + SPA, no boot, no browser (~2s)
npm run test:integration # the engine/chat flows against a real engine and mock model
npm run test:e2e         # Playwright tests in real Chrome (uses your installed Chrome)
npm run test:all         # everything
npm run check            # engine tsc + desktop svelte-check
npm run verify           # check + unit + integration (the gate before landing)
```

Landing runs in the background. Use `node scripts/worktree.mjs land-status` to see progress and failures;
the detailed output is in `.worktrees/logs/`. Landed worktrees and branches remain until manually removed with
`node scripts/worktree.mjs remove <slug>`. Electron end-to-end tests keep their windows and notifications
hidden by default. To watch them, set `HOWLNESS_E2E_SHOW_WINDOWS=1` before running the suite.

The suite is built to stay quick and offline:

- **Unit** covers permissions, file guards, the timeline store, GitHub/diff parsing, the rich-block parser, notification
  policy and formatters. No engine, no network.
- **Integration** (`test/engine.integration.test.ts`) boots the engine once and drives it over HTTP with the
  deterministic mock provider: streaming and cost, `ask_user`, quotes, cancellation + delete, retry, steering,
  attachments and session files, sub-agents, the orchestrator and worktree creation. It uses a pre-bundled engine
  (`.test-tmp/engine-test.mjs`) because importing PI through tsx costs ~10s per boot; the bundle starts in under a second.
- **Desktop shell** — `electron/*.test.ts` covers the pure shell logic (launch spec, READY handshake, URL policy, zoom)
  and the engine supervisor against a fake engine process. `e2e/desktop.spec.ts` launches the real Electron window (the
  suite builds it first) and checks the engine hand-off, close-to-tray, zoom hotkeys, one instance per data folder and
  that quitting stops the engine. It needs a display; on Linux run it under `xvfb-run`.
- **E2E** uses Playwright with `channel: 'chrome'` (nothing to download). It starts one engine and one Vite dev server,
  points the SPA at that engine via `window.__HOWLNESS_ENGINE__` (no rebuild needed), and covers streaming markdown,
  question cards, tool approvals, rich widgets, quoting and cancel/edit/delete. Ports are picked once in
  `scripts/chat-suite.mjs`; the Playwright config is re-evaluated in every worker, so ports and workspace must not be
  generated there.
- Everything runs on a Node that satisfies PI (>= 22.19): the launcher prefers `HOWLNESS_NODE`, then `.tools/node`,
  then the current `node`. Test configs live in `.test-tmp`. E2E runs use separate folders in `.e2e-runs`, or the system
  temp folder when the checkout is under OneDrive. Set `HOWLNESS_E2E_DIR` to choose another E2E output folder.

The separate UI-testing suites (`test/ui-browser.*`, `test/ui-agent.*`) drive a real headless Chrome/Edge against a
fixture app; they are not part of `npm test` and skip themselves when no browser is available.

## Architecture

```
apps/desktop            Electron shell (apps/desktop/electron, TypeScript) + Svelte 5 SPA (Vite, TypeScript)
apps/engine             Node service: HTTP + WebSocket, PI SDK host, features
packages/protocol       shared wire types (events, sessions, reviews)
docs/                   plan, gap analysis, spike results
```

- The engine owns PI sessions in-process (`@earendil-works/pi-coding-agent`, pinned to 1.8.0). All PI imports live in
  `apps/engine/src/pi/`, so upgrading PI is a one-directory change plus conformance tests.
- Sessions are persisted by PI's own `SessionManager` under the app data folder; the UI timeline is an append-only JSONL
  written by the engine, so tool calls, questions and approvals survive a restart.
- Questions block the tool call until answered; approvals are a `tool_call` extension hook that can block a call with a
  reason the model sees.
- The UI talks to the engine over loopback HTTP + WebSocket with a per-launch bearer token and a replay buffer.

Data lives in `%APPDATA%\com.howlness.app` (engine data dir: `%APPDATA%\howlness` when running the engine directly).
Nothing personal is committed: see `.gitignore`.

## Packaging

The supported distribution is the npm launcher above (`npm run package:npm` builds the `howlness-app` payload). The NSIS
installer is optional and unsigned, so SmartScreen warns about it and it does not update itself:

```bash
npm run package             # engine bundle -> page -> shell -> NSIS installer in apps/desktop/release
npm run package -- --dir    # an unpacked app only (quick check, any OS)
```

The engine is bundled by `scripts/package-engine.mjs` into `apps/desktop/build/engine` and shipped next to the app; the
installed shell runs it on its own Node (`ELECTRON_RUN_AS_NODE`), so one runtime serves development and production.

## Known limits

- OpenRouter (PI) is the default backend; the optional Copilot CLI backend cannot do mid-turn steering, the visible
  plan panel, sub-agent cards, agent-picked emoji, session links, My Notes tools or the agent-driven UI testing tools
  (they are PI custom tools). It reports what it can do to the UI, so those controls are absent rather than silently
  broken. Structured questions over ACP need Copilot CLI 1.0.115+; on older CLIs the agent asks in chat text. ACP
  reports tokens/context but not AI credits, so Copilot sessions never show a made-up dollar cost.
- No Jira or Figma integrations (chosen scope).
- Document attachments are extracted to text (PDF, Word, Excel, PowerPoint); images go through PI as image blocks.
- The permission gate runs inside the engine process: it is a guardrail, not a sandbox.
- Agent and skill installs accept only github.com links; a skill folder's files are installed when they are text (binary assets are rejected), and each file is capped at 2 MB.
- MCP servers support stdio and Streamable HTTP. The legacy SSE transport is rejected; OAuth-only servers need a header or environment token because the app has no MCP sign-in screen yet. Project `.mcp.json` files run only after you trust them in Settings.
- PI is pinned exactly; minor releases may break APIs (the adapter and tests are there to make that cheap).
