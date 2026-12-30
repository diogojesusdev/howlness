# AGENTS.md

How an agent session contributes to howlness. `README.md` explains what the app is; `docs/PLAN.md` holds the
milestones and the history behind them; the living decisions are the ADRs in `docs/adr/` (index:
`docs/adr/README.md`). This file covers how to change the code when several sessions are running at the same time.

## The short version

1. **One session, one worktree.** Never edit files in the primary checkout.
2. **Check what you changed, not everything.** `land` runs the gate for you (section 5), so do not run a full
   `npm run verify` first; run only the checks your change needs while you work.
3. **Always land your work on `main` when you finish.** Use `node scripts/worktree.mjs land <slug>` — never by
   hand. A session that changed files is not done until it has landed; work left on a branch does not count.
4. **Say what you did not verify** (section 8 says where). A half-tested claim costs more than an honest gap.
5. **The Electron desktop window is the product.** The browser dev server is for parallel sessions and tests; a
   feature that only works in the browser is not done. Check the desktop window for anything touching the shell,
   clipboard, drag-and-drop, file pickers, notifications or other native integration.
6. **Never touch the running app.** The user normally has the installed howlness window open. Never launch it
   (`npm run app`, the desktop shortcut, the installed exe), never kill, restart or attach to its processes, and
   never write into its data folder (`%APPDATA%\com.howlness.app` — sessions, attachments, `.builtin` skills) or its
   home (`~/.howlness` — the user's agents, skills, MCP servers and agentic hooks).
   For UI checks use your own worktree's dev server and the `ui_*` headless browser; if something can only be seen
   in the desktop window, ask the user to look.
7. **Reuse a running session before starting another.** Every worktree adds test and landing load, and a landing
   runs several suites at once. Before `worktree.mjs add`, list the other coding sessions in your environment (the
   session list / `ListAgents`) and `worktree.mjs list`. If one is already working in the area the request touches,
   or has finished and left its worktree idle, send it the change (`SendMessage`) instead of opening a new one.
   **At most 3 sessions work on howlness locally at once**, counting every agent on this machine (howlness sessions,
   Claude Code and any other harness) that is editing, testing or landing in this repository. The machine has few
   cores: each landing runs up to seven checks at once, and past three sessions every check slows down several
   times, integration tests time out and are retried, and the landing queue backs up behind them. Before starting
   work, count the sessions already running; at three, send the change to one of them or wait — do not start a
   fourth. Remove a worktree when you are done with it (`worktree.mjs remove <slug>`).
   **Stop your dev server** (`npm run dev:fake`) as soon as your UI check is done; an idle one still costs CPU that
   every landing needs.
8. **Report briefly, in plain words, in a fixed shape** (ADR-0026). The user runs several sessions and comes back to yours
   cold. Your final message on howlness work has these parts, in this order:
   - **First line:** `LANDED` or `NOT LANDED` (use the `land-status` result, not your intent). For `NOT LANDED`, add the
     reason after a dash, in plain words.
   - **What changed for the user:** one to three short sentences or bullets, in terms of what they see or can do. Files
     may be named when it helps; exact functions, variables and commit ids only when the user has to act on them.
   - **What needs the user,** only when there is something: a decision, a step they must take, a failure, unfinished work,
     or a choice you made for them. Say here that something was not checked only when the main result is untested or
     the user has to check it.
   - **A collapsed "Technical details" block** (`howl-details`; in another harness, a short last section with that title),
     only when there is something to keep: causes, checks run, minor unchecked items, flakes, ADRs added or superseded,
     things you noticed but left alone.

   No preamble and no recap of the request.

9. **Never block on the work you handed over.** A session running a landing, a push, a build, a review or any other long
   run reports back as a message: start or message it with `notify_me`, or `watch_session` it, end your turn, and act on
   the message that arrives. `wait_for_session` holds the turn — nothing else runs, the user cannot talk to you, and a
   long wait is refused without a `reason` — so it is only for an answer this very turn has to use.
10. **Check the ADRs, and write one when a decision is made.** Before you design or change behaviour, read
   `docs/adr/README.md` and any ADR in the area you touch. If the request or your plan conflicts with an Accepted ADR,
   do not reverse it silently: name the ADR and ask the user first. When a real decision is made — one a future prompt
   could plausibly reverse, including a choice the user makes in the conversation — write or supersede an ADR in
   `docs/adr/` in the same change. Ask the user about anything you are not sure of and cannot infer from their prompt
   or intent. See section 7.

## 1. Start a session

The primary checkout (the folder containing this file) is the **integration checkout**: it stays on `main` and
stays clean. Every session works in its own worktree, on its own branch.

```powershell
node scripts/worktree.mjs add fix-scope-rail
```

That creates `.worktrees/fix-scope-rail` on branch `howl/fix-scope-rail`, links the pinned Node toolchain and
`node_modules` from the primary checkout (ready in a second, no `npm install`), and prints the ports for this
session:

```
HOWLNESS_PORT=8788
HOWLNESS_UI_PORT=1421
HOWLNESS_DATA_DIR=...\.worktrees\fix-scope-rail\.dev-data
```

Then `cd` into the worktree and work there. Everything below runs from inside it.

| Command | Purpose |
|---|---|
| `node scripts/worktree.mjs add <slug>` | New worktree + branch, ports printed |
| `node scripts/worktree.mjs add <slug> --install` | Same, but a real `npm install` (see 1.1) |
| `node scripts/worktree.mjs list` | Worktrees, their branches, ports, dirty flag |
| `node scripts/worktree.mjs ports <slug>` | Re-print the ports |
| `node scripts/worktree.mjs land <slug>` | Verify and merge to `main` (section 5) |
| `node scripts/worktree.mjs remove <slug>` | Remove; refuses if dirty |
| `node scripts/worktree.mjs install <slug>` | Replace linked `node_modules` with a real install (see 1.1) |

**Why worktrees and not just branches:** two sessions cannot have different branches checked out in one
working tree. Branches only run in parallel when each has its own checkout, so a worktree per session is what
makes parallel branches possible at all.

### 1.1 Shared dependencies, and when they are not enough

The default links `.tools` and the three `node_modules` directories from the primary checkout. That is correct
for work that changes `apps/engine`, `apps/desktop` or `scripts`. It is **wrong** when your task changes a
workspace package or the dependency set, because `@howlness/protocol` resolves to the primary checkout's copy:

```powershell
node scripts/worktree.mjs add protocol-add-boot-id --install
```

Use `--install` if you touch `packages/protocol`, `package.json`, or anything under `node_modules`. It costs
~500 MB and a minute; correctness is worth it. If you only find out later, `node scripts/worktree.mjs install <slug>`
swaps the links for a real install (it removes the links first, so it never writes into the primary checkout).
`land` refuses such a branch while its `node_modules` is still linked.

## 2. Run it

| Command | What it does |
|---|---|
| `npm run dev:fake` | Engine + Vite with the deterministic mock model (no API key) |
| `npm run dev` | Same, against OpenRouter (`OPENROUTER_API_KEY`) |
| `npm run app` | Electron dev window with visible logs; desktop shortcuts use a detached launcher, logging to `%LOCALAPPDATA%\howlness` |

Read the ports the worktree printed and set them before running, otherwise two sessions collide:

```powershell
$env:HOWLNESS_PORT='8788'; $env:HOWLNESS_UI_PORT='1421'; $env:HOWLNESS_DATA_DIR="$PWD\.dev-data"
npm run dev:fake
```

`HOWLNESS_PORT` is the engine (default 8787), `HOWLNESS_UI_PORT` is Vite (default 1420), `HOWLNESS_DATA_DIR`
is where sessions, attachments and logs are written.

**The Electron window is the main use-case.** `npm run app` is how people use howlness; `dev` / `dev:fake` in a
browser exists so parallel sessions and Playwright can run without the shell. A change that renders,
handles files or uses browser APIs must be checked in the desktop window as well — the browser does not prove
Electron behaviour, and `apps/desktop/electron/main.ts` decides what the window passes through (the page is served as
`app://howlness` with a CSP header, new windows and navigation away from the app are refused, and only web and mail
links open externally). The page never touches Node: everything native goes through `window.howlness`
(`apps/desktop/electron/preload.ts`, typed as `DesktopBridge` in `packages/protocol`).

**Only one Electron window at a time.** The shell sets the engine's data directory itself
(`%APPDATA%\com.howlness.app`, or `HOWLNESS_USER_DATA` for a throwaway copy) and starts the engine on a random port,
so `HOWLNESS_DATA_DIR` and `HOWLNESS_PORT` have no effect on it — two windows would share a single session store. The
shell holds a single-instance lock on that folder, so a second launch just shows the first window. Run `npm run app`
from one checkout at a time; use the dev servers for parallel sessions.

The desktop shortcut starts the shell with `--built`: when `.dev-cache/page` was built from exactly the current page
sources (`scripts/lib/dev-page.mjs` hashes them) the window loads that copy through `app://howlness`, as the installed
app does, and Vite is not started, so the loader lasts about a second. Otherwise that launch uses Vite and rebuilds the
copy in the background; while the window is open, source changes rebuild it and reload the window (a failed build keeps
the last good copy). `npm run app` stays on Vite, which is what to use when working on the UI itself.

That window belongs to the user, not to your session: leave a running instance alone — do not launch a second one,
do not kill or restart it, and do not point a test at it. Your worktree's own dev servers (`npm run dev:fake` with its
own ports) plus the `ui_*` headless browser are what a session verifies with.

**Shell code runs in Electron's Node, and so does the engine.** `npm run app` starts the engine with the Electron binary
in `ELECTRON_RUN_AS_NODE` mode, the same way the installed app does; the engine removes that variable from its own
environment at start-up (`apps/engine/src/runtime.ts`) so tools an agent runs do not inherit it. Code that spawns the
engine's own runtime (`process.execPath`) must go through `withNodeMode()`. `HOWLNESS_NODE` pins a different Node for
the dev engine only. A change to `apps/desktop/electron` (the *shell*) takes effect only when the window is relaunched:
re-run `npm run app`, or use `node scripts/dev-electron.mjs --auto-relaunch`.

## 3. Verify

| Command | Covers | Cost |
|---|---|---|
| `npm run test:unit` | Engine + UI unit tests | seconds |
| `npm run test:integration` | Boots the real engine, mock provider, `ask_user` round-trip | ~90 s |
| `npm run test:e2e` | Playwright against the app in system Chrome | minutes |
| `npm run test:e2e -- smoke.spec` | The smoke set of main flows, which blocks a release (ADR-0039) | ~2 min |
| `npm run typecheck` | Engine `tsc --noEmit` | seconds |
| `npm run check` | Engine `tsc` + desktop `svelte-check` | ~20 s |
| `npm run verify` | `check` + unit + integration | ~2 min |

`npm run verify` is the full suite and is **CI's job on `main`** (every push, see section 6). You do not need to run
it before landing: `land` runs only the checks your change needs, in parallel (section 5). Run the full `verify`
yourself only when you change shared code (`packages/`, root files, `scripts/`) and want to know early.

Anything that renders is not verified until it has been looked at. Use the `ui_*` tools (`ui_open`,
`ui_snapshot`, `ui_act`, `ui_assert`, `ui_logs`, `ui_screenshot`) against the running app and read `ui_logs`
before claiming a UI change works. A passing unit test says nothing about a button that does nothing.

## 4. Conventions

- **Node 22.19+** is required by PI. The pinned binary is `.tools/node/node.exe`; `HOWLNESS_NODE` overrides it.
  `.tools` is not in git, so in a worktree without the link (or without `--install`) every test fails with a
  confusing "needs Node.js 22.19+" message that has nothing to do with your change.
- **TypeScript is `strict`.** No `any` to silence a real type problem; fix the type.
- **UX rules:** any change that adds, moves or restyles something a user sees follows `docs/UX.md`, using the
  `howlness-ui` skill (`.claude/skills/howlness-ui`): look at the screen first, copy the nearest pattern, then
  screenshot and critique the result at default and narrow widths before reporting. Add a rule to `docs/UX.md` when
  the user corrects something it does not cover.
- **UI kit:** build UI from `apps/desktop/src/lib/ui/`, documented in its `README.md` and shown in every state on `/kit.html` of a
  dev server. Do not hand-roll buttons, dialogs, questions (`window.confirm`), switches, segmented choices, search boxes, loading
  or empty states, selects, cards or panel collapse arrows (ADR-0029).
- **Actions:** a button says what it does with `action="delete"` from `apps/desktop/src/lib/actions.ts`, which brings the icon.
  `actions.test.ts` fails when the words name one action and the icon another.
- **Text:** sentence case, `--type-*` sizes, `--mono` only for code, paths, branches, commands and ids (ADR-0030).
  Utility actions (Explorer, VS Code, GitHub, copy, refresh) are icon-only `IconButton`s whose `label` is the tooltip.
  If a control you need is missing and would exist 3+ times, add it to the kit (export it, document it, migrate the
  copies); `lib/ui/uiKit.test.ts` fails on any raw `<select>`, `ws-btn-*` button, icon button, card or collapse control outside `lib/ui`.
- **Tooltips:** hover text on a plain element is `data-tip="…"` (the app's own tooltip, `components/Tooltip.svelte`),
  never a native `title="…"` (the browser's, which can show next to it). Kit components take `label` / `title` props
  and handle it. `lib/ui/nativeTitle.test.ts` refuses any file that gains a native `title=`.
- **Tokens:** colours come from `apps/desktop/src/lib/theme/tokens.css` (`var(--token)`, or
  `color-mix(in srgb, var(--token) N%, transparent)` for a translucent one), never a hex or `rgba()` literal.
  `lib/theme/tokens.test.ts` refuses any new literal colour, px font size or numeric z-index past its per-file baseline
  (the "Tokens" section of `lib/ui/README.md`).
- **Icons:** render `Icon.svelte` using the vocabulary in `apps/desktop/src/lib/icons.ts`. Reuse the same
  semantic icon for the same action throughout the UI; use `open-vscode` and `open-explorer` for those actions.
  Add a shared semantic name when an action needs a new icon.
- **No linter or formatter is configured.** Match the file you are editing: 2 spaces, single quotes,
  semicolons, arrow functions, `.mjs` for scripts. Do not reformat a file you only came to change one line in.
- **PI is pinned to an exact version** (`@earendil-works/pi-coding-agent@1.8.0`). All PI imports live in
  `apps/engine/src/pi/` so upgrading it stays a one-directory change. Do not import PI outside that folder.
- **Wire types belong in `packages/protocol`**, not duplicated in the engine and the UI.
- **Secrets never enter the repo.** The OpenRouter key lives OS-encrypted in the app data folder (Electron
  `safeStorage`) or in `OPENROUTER_API_KEY`; `.env*` and `secrets.local.json` are ignored. Never commit a key, a token or a log.
- **Scratch files go in `.tmp-<name>/`**, never the repository root, and never into a commit. `.tmp-*` and
  `.dev-data/` are ignored.
- **Commit messages:** imperative subject, then a body that says *why*. Keep each commit one coherent change —
  a landed branch becomes main's history.

## 5. Landing on main

There are no pull requests here: a finished session merges to `main` itself. Do it only through the script,
which enforces the conditions that make that safe.

**Landing is mandatory, not optional.** When your work is finished, you land it on `main` — do not stop at a
committed branch, and do not wait to be asked. Use `--wait` so you see the outcome, and if the entry ends as
`needs-attention` or `failed`, fix it and land again until it is on `main`. Report the session as done only after
`land-status` shows it landed. The only exceptions are work the user explicitly says not to land, and a landing
blocked by something you must not touch (see "When the tree is dirty and it is not yours"); in both cases say so
plainly instead of leaving the work silently unlanded.

```powershell
node scripts/worktree.mjs land fix-scope-rail             # queue it; a background worker lands it
node scripts/worktree.mjs land fix-scope-rail --wait      # or block until it has landed
node scripts/worktree.mjs land-status                     # the queue, and what needs attention
```

`land` adds the branch to `.worktrees/landing-queue.json` and makes sure one **detached** background worker is
running (closing your session cannot kill it; `land-status` restarts a dead one). `--wait` just polls the queue and
prints progress. The worker lands the queue in order.

When consecutive queued entries are compatible desktop-only changes, the worker may stage up to four together in
an isolated checkout and check the combined tree once. It moves `main` only after that tree passes; conflicts or
failed checks fall back to individual landings. The source worktrees and branches remain unchanged, so their commit
IDs can differ from the landed commits. Dependency changes, signed commits and custom hooks use individual landings.

For individual entries it:

1. **Rebases** onto current `main` — the branch must be on top of what everyone else landed.
2. **Checks** the *rebased* tree, scoped to what changed (`scripts/lib/landing-checks.mjs`) and **in parallel**, so
   the wall time is about the slowest step, not the sum. A step that already passed on the identical tree is
   skipped. When up to three test files of a suite fail, those files run once more, alone, after the other checks: failing
   again fails the landing, and passing lands it but `land-status` lists them as `flaky (passed on retry)` (ADR-0066). If
   your landing lists one, name it in your report; if your change touched that area, fix it.

   | Changed | Steps (run together) | Expected |
   |---|---|---|
   | docs, `.github/`, `e2e/` | none | 0 s |
   | `apps/engine/test/**` (unit tests) | engine unit | ~35 s |
   | `apps/desktop/**` | svelte-check + desktop tsc + desktop unit | ~90 s |
   | `apps/engine/src/**`, integration tests | engine typecheck + engine unit + integration (only the files of the area changed, see `INTEGRATION_AREAS`, when every changed file is in one; otherwise all) | 1-4 min, depending on load |
   | `packages/protocol/` | type checks + both unit suites + integration, not the landing-tool tests | 2-4 min |
   | root files, `scripts/` | everything, the landing-tool tests included | 2-4 min |

   Times are for an idle machine. They grow several times over when other sessions are running tests.
   The landing-tool integration tests run for landing-tool or shared changes; the full integration suite also
   includes them.
3. **Moves `main`** only if `main` has not moved since the rebase (compare-and-swap). If it moved, it rebases and
   checks again.
4. **Syncs** the primary checkout. It does **not** push: landing means `main` moves locally. The worktree and branch
   remain; remove them later with `node scripts/worktree.mjs remove <slug>` when no longer needed.

**Pushing to `origin` is only done when the user asks for it** (a push publishes a release, section 6). Then run
`node scripts/worktree.mjs push` from the primary checkout; never push by hand.

A landing rebuilds the page of this checkout, and a dev window (`npm run app`) that is open on it reloads when it
does: that reload is the landing, not a crash. The window asks the engine for its state again and keeps the
workspaces it shows while it waits, so a reload never looks like the repos and sessions were deleted.

`land-status` shows each entry's current steps, and wait and run time once it ended. The full log, streamed
step by step, is `.worktrees/logs/<entry>.log`.

A refusal never stops the queue. An entry ends as `needs-attention` (a rebase conflict, local edits in the primary
checkout to the same files, or a dependency change checked against linked `node_modules`, see 1.1) or `failed`
(a check, or a missing worktree). `main` is untouched by those, and the next entry goes on. Fix it in the worktree,
or commit or revert the primary edits, then run `land` again.

If a worker is killed mid-landing (its terminal or session closed), the entry it was on is requeued by the next
worker, so `land-status` never shows a `running` entry that nothing is working on for long.

Rules that follow from this:

- **Never `git push` to `main` by hand, and never `--force`.** Only `land` moves `main`, and `worktree.mjs push`
  (on the user's request) publishes it. The app's own pre-push guard refuses force pushes and branch deletions
  (`docs/PLAN.md`).
- **A fast-forward pull of `main` from `origin` is allowed when the user asks for it.** Run
  `git pull --ff-only` in the primary checkout, only while it is clean; never force, reset or stash. It does not
  replace `land` for your own work.
- **A conflict is resolved in the worktree**, then `land` is run again. Do not resolve it by overwriting the
  other side.
- **If a check fails after the rebase, fix it or ask** — someone else's change and yours disagree, and that
  disagreement is real information.
- **Uncommitted local edits in the primary checkout** only block a landing that touches the same files. Leave
  other sessions' edits alone.

### When the tree is dirty and it is not yours

The primary checkout can contain uncommitted work from another session that is running right now. If you see
changes you did not make: **stop**. Do not commit them, do not stash them, do not revert them, do not "clean
up". Write your work in your own worktree and leave those files alone. `land` will refuse until that session
finishes, and that refusal is correct.

## 6. Current gaps

Honest state of the repo, so you do not mistake a missing safety net for a passing one:

- **Every green merge to `main` publishes `howlness-app` to npm** (`release.yml`: build, smoke test, `npm publish`,
  tag `vX.Y.Z`; version = `major.minor` of the root `package.json` + the run number), and installed copies pick it up
  through the launcher. Landing alone publishes nothing (`land` does not push); a push to `origin` is a release: what reaches `main` there is on users' machines within hours. Bump `minor`
  by hand for a larger release. The launcher (`packages/launcher`, published as `howlness`) is published by the same
  `publish` job when the version in its `package.json` is not on npm yet (bump it to release one); a payload that needs a newer launcher sets `minLauncher` (`scripts/lib/npm-payload.mjs`).
  `howlness-app-copilot` (the `--copilot-only` edition, no PI packages) is published alongside it, so keep PI imports in the
  engine lazy (`import('@earendil-works/…')` inside functions, never at the top of a module) or that edition will not boot.
  Nothing publishes until the `NPM_PUBLISH` repository variable is `true` and the trusted publisher is configured on npm. Design: `docs/DISTRIBUTION.md`.
- **CI runs after the fact.** `.github/workflows/release.yml` runs `npm run verify` and the browser smoke set
  (`e2e/smoke.spec.ts`, ADR-0039) on every push to `main` (docs-only pushes excepted) and on pull requests, and
  publishes when `main` is green. The smoke set also runs on macOS
  (`cross-platform.yml`), reporting only (ADR-0042). Locally, `land` is still the gate before `main` moves, and it runs no browser test:
  when a change touches a main flow, run the smoke set. The rest of the browser suite runs only by hand.
- **No linter or formatter.** Style is by convention, not by enforcement.
- **`main` can be briefly red.** A commit taken while a session was mid-flight can leave `main` inconsistent;
  `npm run check` tells you. Do not paper over it — the fix belongs in the session that owns the change.
- **Integration tests need a free port** and ~90 s; they boot a real engine rather than mocking it.
- **E2E needs system Chrome or Edge**, not a downloaded browser.

## 7. Decisions live in `docs/adr/`

`docs/adr/README.md` indexes every Accepted decision: one small file per decision, immutable once accepted. This
section is the detail behind rule 10; every session is expected to follow it without being asked.

- **Read the index first.** `docs/adr/README.md` is short, and each ADR says what was decided and why. Check it, and
  the ADRs in the area you are about to touch, before designing or changing behaviour. `docs/UX.md` rules bind what a
  user sees; `docs/PLAN.md` §1/§13 and the topic docs hold the history and the designs behind the ADRs.
- **Never reverse an Accepted ADR silently.** If the prompt or your plan contradicts one, do not implement the
  change and do not quietly work around it: stop and ask the user (`ask_user`), naming the ADR, what it decided and
  why, and what the change would give up. Only the user can supersede an Accepted decision.
- **Write or supersede an ADR as part of the work.** When a real decision is made — a choice with trade-offs a
  future prompt could plausibly reverse, including one the user makes in the conversation — write the ADR (or the
  ADR that supersedes the old one) without waiting to be asked, and not only when the prompt is about ADRs. Do not
  write one for a bug fix, a routine feature, or anything already covered by `docs/UX.md` or an existing ADR.
- **Ask when the prompt and the code do not settle it.** When two ways are both defensible and the user's prompt or
  intent does not tell you which, ask the user rather than guessing; never invent a decision silently. Record the
  answer as an ADR when it has lasting consequences.
- **Flow:** copy `docs/adr/TEMPLATE.md` to `docs/adr/NNNN-kebab-title.md` with the next number, Status `Accepted`,
  the date and the sources (PLAN entry ids, docs, commits — never an invented reason or date). Add it to the
  `docs/adr/README.md` index (its area's table) in the same commit. To change an Accepted decision, write a new ADR
  that says what it supersedes and mark the old one `Superseded by ADR-NNNN`; never rewrite its why or date.
- ADRs are docs: a docs-only landing runs no checks and does not trigger a release. In the final
  report, name any ADR you added or superseded in the technical details.
