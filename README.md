# howlness

A desktop app for working with coding agents. Run long-lived agent sessions in your own repos and folders, approve what
they do, review pull requests with them, and keep the whole conversation, cost and context in one window.

It is built on [PI](https://github.com/earendil-works/pi) with OpenRouter or DeepSeek models, and a session can instead
run on the locally installed **GitHub Copilot CLI**. Runs on Windows and macOS (Linux works too); Windows is the most
tested.

![A session in a project: streaming markdown, a diagram and the session rail](docs/images/chat.png)

*Screenshots use a made-up demo project and the built-in mock model.*

## Features

**Work with agents**

- **Sessions** — streaming markdown, code, tables, Mermaid and rich blocks; thinking and tool cards; stop, retry, edit and
  resend. Send while the agent works: messages queue, or steer the running turn. Continue a session on another model or
  backend from a hand-off summary.
- **Questions and approvals** — the agent asks with choice cards, and every tool call can be gated (allow once, for the
  session, always, or deny) with deny-by-default rules for dangerous commands and secret paths. The default Auto mode
  lets a fast model approve routine calls and block risky ones, and asks you when it is unsure.
- **Visible plan** — the goal and todo progress stay above the chat. Expand the bar to see the steps.
- **Sub-agents and Workspace Master** — delegate to child sessions, or let a Workspace Master start, message and link the
  sessions of a workspace.
- **Personas, skills and MCP servers** — built-in and your own personas (Copilot `.agent.md` agent files) and `SKILL.md` skills (project, personal
  or installed from GitHub), and stdio or HTTP MCP servers in the Copilot `mcpServers` format, with a trust step for a
  project's `.mcp.json`.
- **Built-in craft skills** — `ui-ux-craft` is on by default, with its design patterns, critique rubric and browser audit.
  The PR title/description writer ships as `pr-description`, with its template and Mermaid guide. It defaults on only
  in recognized OpenSpec stores (`openspec/` plus `.openspec-store/store.yaml` with a store id), not ordinary code repos.
  Explicit Configure and workspace capability choices take precedence; personal and project skills still override built-ins.
- **Per-session control** — model, reasoning effort, context size and skills, with USD cost per session and per workspace.
- **Agentic hooks** — your own prompts or commands at moments of a session (a tool call, the final answer, a commit, a
  budget, a schedule…) that may allow, deny, rewrite, send the agent back or act; scoped to repos or folders, fail-open,
  and visible in the chat as one row per trigger. Hooks are experimental and off until you turn them on in Configure or
  Workspace settings. In **Configure → Agentic hooks**, select **New hook** to brainstorm
  with an agent or build one manually ([design](docs/AGENTIC-HOOKS.md)). Your hooks, personas (in `agents/`), skills
  and MCP servers live in `~/.howlness/customize`.

![A tool call waiting for approval](docs/images/approvals.png)

**Work in your project**

- **Workspaces** — repos (app-owned clones) and folders, each with its sessions, git state, an optional worktree per
  session and a pre-push guard.
- **Files and source control** — browse and edit files, with changed-file badges and a diff against `HEAD` or the base. Ctrl/Cmd+F searches the open text file, including embedded viewers, editors, document overlays, notes, and diffs. Enter/F3 goes to the next match, Shift goes back, and Escape closes find without discarding edits. HTML artifacts search their source; live sandboxed previews stay isolated. The Source control tab flags open review comments, failing CI, uncommitted changes, and unpushed changes once per workspace, and lists the approvals on each pull request.
- **Terminal and Run** — interactive shells in the folder; one click has an agent work out how to run the project.
- **Notes and memory** — a private notebook only you write, and a small agent memory its sessions keep and reread, so a new
  session starts knowing the place.
- **Artifacts** — agents publish reports, plans and specs you read next to the chat. Highlight text and use **Quote
  selection** to add just that passage to your next message, or use the quote icon with nothing selected for the whole artifact.
- **UI testing** — agents open the running app in a headless browser, click and assert on their own, and attach
  screenshots, instead of asking you to check.

![Editing a file with its uncommitted diff](docs/images/files.png)

**Review pull requests**

- Add a pull request by link or search on any configured GitHub host, read the diff, and run one reviewer or two plus a
  judge. Findings show the exact suggested change and the code that explains it; draft line comments, save them as a
  pending review on GitHub, and submit only after a confirmation. Review sessions are read-only by policy.

**OpenSpec** — a folder with `openspec/` gets a change workflow: propose, apply and archive steps, checks, a local
environment panel and per-change cost and retrospective.

**Desktop shell** — Electron window with tray and native notifications; the OpenRouter and DeepSeek keys are encrypted
with the OS (`safeStorage`); the engine runs as a supervised child process on loopback with a per-launch token.

## Install

```powershell
npx howlness
```

Needs Node.js 18+ for the launcher and no admin rights. The first run installs the app under `%LOCALAPPDATA%\howlness`
and adds a Start-menu shortcut on Windows; on macOS it uses `~/Library/Application Support/howlness` and adds
`~/Applications/howlness.app`, and on Linux `~/.local/share/howlness` with a desktop entry. Updates are automatic and verified before they apply (a version that fails to start is
rolled back).

```powershell
npx howlness update --force   # check now        npx howlness rollback    # previous version
npx howlness status           # what is installed npx howlness uninstall   # remove (--purge also removes sessions)
npx howlness --copilot-only   # Copilot CLI only, smaller install (--full goes back)
```

Design: [docs/DISTRIBUTION.md](docs/DISTRIBUTION.md).

## Requirements

- **Windows 10/11 or macOS** (Linux works, less tested). Status and open items: [docs/CROSS-PLATFORM.md](docs/CROSS-PLATFORM.md).
- **In the full edition, an OpenRouter or DeepSeek API key** (Settings → Models), stored encrypted with
  the OS and never written to a config file. Pick the matching backend; sessions use its own models. The Copilot-only
  edition has neither backend and needs no such key.
- Optional: the **GitHub Copilot CLI**, signed in with `copilot login`, for the Copilot backend
  ([design and limits](docs/COPILOT-BACKEND.md)).
- Optional: **`gh`** signed in, for pull-request status and reviews.
- Optional: **Chrome or Edge**, for the agents' UI testing (nothing is downloaded).

## Develop

```powershell
npm install
npm run dev:fake   # engine + UI with the deterministic mock model, no key needed
npm run app        # the desktop window
```

Run from source, the window reloads as soon as the page sources change (a landing on this checkout does too) and
re-reads the engine state, so the repos and sessions it shows come back with it instead of looking deleted.

Running from source, the test suites, the UI-testing tools and packaging are in [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).
Contributions go through per-session worktrees and a verification gate: read [AGENTS.md](AGENTS.md) first.

```
apps/desktop      Electron shell + Svelte 5 UI
apps/engine       Node service: HTTP + WebSocket API, PI host, features
packages/protocol shared wire types
docs/             plan, decisions (adr/), design notes, development guide
```

## Known limits

- The Copilot CLI backend cannot steer mid-turn and lacks the plan panel, sub-agent cards, session links, My Notes tools
  and the UI-testing tools; the UI hides what it cannot do. Structured questions need Copilot CLI 1.0.115+.
- No Jira or Figma integrations.
- Attachments are extracted to text (PDF, Word, Excel, PowerPoint); images go to the model as images.
- The permission gate is a guardrail, not a sandbox.
- Agent and skill installs accept only github.com links. MCP supports stdio and Streamable HTTP; OAuth-only servers need a
  token in a header or environment variable.
- PI is pinned to an exact version.
