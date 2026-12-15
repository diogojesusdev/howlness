# Developing howlness

Moved out of the README: running the app from source, the test loop, the UI-testing tools and packaging. Contribution rules
(worktrees, landing) are in [AGENTS.md](../AGENTS.md).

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
On Windows, the first dev launch also creates a branded Electron copy in `.dev-cache/electron`, so Task Manager shows
howlness instead of Electron. The cache is rebuilt when Electron or the app icon changes.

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

File references in agent replies keep their destination. Relative links resolve in the current workspace; absolute
paths, `file:///` links and `../` paths can point to another folder. Hover previews only read files inside added
workspaces (including symlink checks); clicking a file outside those folders opens it in VS Code. Remote HTTPS links,
including GitHub blob links, open the original URL with its revision and line anchor and do not request a local preview.
Agents must use the full local path or original remote URL, not a shortened filename from another repository.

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

## Packaging

The supported distribution is the npm launcher above (`npm run package:npm` builds the `howlness-app` payload). The NSIS
installer is optional and unsigned, so SmartScreen warns about it and it does not update itself:

```bash
npm run package             # engine bundle -> page -> shell -> NSIS installer in apps/desktop/release
npm run package -- --dir    # an unpacked app only (quick check, any OS)
```

The engine is bundled by `scripts/package-engine.mjs` into `apps/desktop/build/engine` and shipped next to the app; the
installed shell runs it on its own Node (`ELECTRON_RUN_AS_NODE`), so one runtime serves development and production.

