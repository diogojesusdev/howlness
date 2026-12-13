# Performance: startup and several live sessions

Measured on this machine (Windows, Node 22.23.5) while another session was using it. Numbers are medians of
three runs unless marked otherwise; the machine was under load, so treat absolute values as pessimistic and the
before/after ratio as the useful part.

Two probes produce the numbers below:

| Probe | What it measures |
|---|---|
| `scripts/perf-boot.mjs` | spawn → `HOWLNESS_READY` for the compiled engine, plus the engine's own stage timings |
| `scripts/perf-smoke.mjs` | boot → state → session → answer, with the mock provider |
| `scripts/perf-markdown.mjs` | streaming markdown cost: every token vs 12 renders/s |
| `scripts/perf-timeline.mjs` | one tool result in a long thread |

The compiled engine is what packaging ships; `tsx` in development adds its own startup and cannot run inside the
agent sandbox (it needs a process pipe), so the dev path was not benchmarked.

## Headline

| | Before | After |
|---|---|---|
| Engine listening (quiet machine) | 4.0–6.8 s | 0.48–0.77 s |
| Engine listening (loaded machine, same session) | 12.4–20.5 s | 0.74–1.92 s |
| Engine's own boot work | 60–180 ms | 4–15 ms (plus listen) |
| Streaming a 16 KB answer: markdown CPU | ~48 s | ~2.8 s (+ one 44 ms render at the end) |
| Finishing one tool in a 600-item thread | 5.6 ms + 181 KB written | one appended line |
| Session index writes while 4 sessions stream | one full synchronous rewrite per usage/state event | ≤5 writes/s, compact, only when changed |

## Startup: where the time went

**The PI SDK import was 90 %+ of boot.** `import '@earendil-works/pi-coding-agent'` loads the package's barrel
entry, which re-exports the whole CLI, the interactive TUI, the bundled extensions and the theme utilities. Its
module graph took **2.5 s on a quiet machine and 5–15 s under load** — all of it *before* `main()` ran, because
both `sessions.ts` and `pi/runtime.ts` imported it statically. The engine's own work at that point was ~85 ms
(dirs 6 ms, `ModelRuntime.create` 50–140 ms, listen 60–180 ms).

What changed:

- `apps/engine/src/pi/runtime.ts` — `ModelRuntime` is a type-only import; the value is imported lazily inside
  `init()`. `init()` is idempotent, `whenReady()` lets a session creation wait instead of failing, and the last
  catalog is cached in `<data>/models-cache.json` so the picker is populated before the SDK loads.
- `apps/engine/src/sessions.ts` — `#open()` loads the SDK on demand (`loadPiSdk()`), so the engine's module graph
  no longer contains it.
- `apps/engine/src/main.ts` — the server listens and prints `HOWLNESS_READY` first; the runtime boots 1.5 s later
  (`bootModels`), after the UI's first state/chat requests have been served. `/api/state` returns the cached
  catalog instead of awaiting `models.list()`. `stage('models')` now reports the real import cost.
- `apps/desktop/src/lib/store.svelte.ts` — when the first state has no models (cold cache), `loadModels()` asks
  `/api/models` in the background; on warm launches the cache makes that unnecessary.

**Boot no longer rewrites the session index.** `SessionHost.#load()` used to `#save()` unconditionally, rewriting
the whole index every launch. It now writes only when a crashed `running` session was actually repaired.

## Runtime: CPU and I/O with several sessions

### Streaming markdown was quadratic (fixed)

`Markdown.svelte` re-rendered the whole accumulated answer on every token: `marked.parse` + `highlight.js` +
`DOMPurify.sanitize` + a full `innerHTML` replacement. `scripts/perf-markdown.mjs` runs the same code path at a
realistic 50 tokens/s:

| Answer | Stream lasts | Every token (with highlighting) | 12/s, code escaped | Saved |
|---|---|---|---|---|
| 1 KB | 3 s | 2.0 s | 0.0 s | 98 % |
| 4 KB | 13 s | 3.9 s | 0.2 s | 94 % |
| 16 KB | 53 s | **48.2 s** | **2.8 s** | 94 % |

The cost is O(n²) in the length of the reply, so one long answer used to pin a core for the whole stream. Two
changes in `ChatView`/`Markdown` fix it:

- the streaming bubble renders at most every 80 ms (12/s);
- while streaming, code blocks are escaped instead of highlighted (`renderMarkdown(text, { highlight: false })`).
  `highlight.js` is ~2/3 of each render; the finished message is still rendered with highlighting, and that final
  render costs ~44 ms for 16 KB — paid once, not per token.

### Timeline rewrites (fixed)

`TimelineStore.replace()` rewrote the entire `.timeline.jsonl` for every finished tool, question and approval:

| Thread | Per replace | 150 tool results |
|---|---|---|
| 200 items / 59 KB | 4.1 ms, 59 KB written | 207 ms, 2.9 MB written |
| 600 items / 181 KB | 5.6 ms, 181 KB written | 848 ms, 26.6 MB written |

The file is append-only already, so a replacement is now appended and `list()` keeps the last line per id
(first position wins). `removeItem()` still rewrites, because deletion has to compact the file. A test covers a
reload after a replacement.

### Session index writes (fixed)

`#save()` serialised and pretty-printed every session record synchronously on each run start/end, usage record,
question, approval and rename. With several sessions streaming that is a full JSON write per message per
session. It is now a dirty flag flushed at most every 200 ms (and immediately on `remove`/`dispose`), written
compact instead of pretty-printed.

### Meeting-a-session metadata reads (fixed)

`summary()` read `<id>.meta.json` synchronously from disk for every session, and `/api/state` maps every record —
so each state fetch cost one file read per session, including 1000-session stores. Metas are cached in memory and
updated on write.

### Background work in the UI (fixed)

- **Git polling**: `ScopePage` polled `git status` every 10 s, which is 5–6 `git` processes per repo and per
  worktree. It now pauses while `document.hidden` (tray), never overlaps requests, and refreshes on return.
- **Tray updates**: `applyTray()` invoked Tauri on every `session.updated` (usage, run start/end, questions).
  It is debounced to one update per 250 ms burst.
- **Decorative animations**: spinners, pulses and sheens kept animating while the window sat in the tray. A
  `visibilitychange` class (`hl-window-hidden`) pauses `animation-play-state` for the whole document.

## More than four live sessions (measured 2026-12-13)

**Question: do many sessions slow each other, or is it only the UI?** Both, in different amounts.

- **The engine is one thread, so sessions do slow each other.** `scripts/perf-sessions.mjs --sessions 8` (mock model, so
  every turn is CPU-bound): one session alone ran 159 turns/min; each of eight ran 59 turns/min (2.7x slower), the
  median tool call went from 3 ms to 66 ms and `/api/state` while busy took p50 2.1 ms, p95 70 ms. With a real model
  most of a turn is waiting on the network, and the engine's own cost is about 20-25 ms of CPU per model call, so the
  engine only saturates when several sessions run tool loops back to back. The new "Engine event loop" line in
  `read_session` diagnostics shows it when it does.
- **The UI cost is mostly animation, not scripting.** Typing latency did not move with eight streaming sessions
  (p50 4.6 ms idle, 4-6 ms with eight). Page JavaScript was about 250 ms per 10 s. What grew was the main thread's
  style/layout work: 2.5-2.7 s of task time per 10 s with eight running sessions against 0.2 s idle, 800-930 ms of it
  style recalculation, all from the looping pulses on the running marks of the rail.

**Ranking** (what the engine profile and the UI runs say is worth doing, most effective first; "done" means in this
change):

| # | Candidate | Measured effect | State |
|---|---|---|---|
| 1 | Stop the rail's looping pulses beyond four running sessions (`PULSE_LIMIT`, `data-pulse="limited"`) | UI main-thread task time 2.6 s to 1.95 s per 10 s, style recalculation 930 to 377 ms (8 sessions) | done |
| 2 | Batch timeline writes: one `appendFileSync` per session per 80 ms instead of one per item | about 4% of engine busy time | done |
| 3 | Pin `PI_PACKAGE_DIR` once so PI stops walking directories with `existsSync` for every system prompt | about 7% of engine busy time | done |
| 4 | Fewer or smaller tool declarations per session (PI round-trips every tool schema through JSON each loop iteration) | 11% of engine busy time, the largest left | not done: changes what the agent can see |
| 5 | Coalesce `text.delta` frames in the `EventHub` | 6.6% of busy time in WebSocket writes | not done, as before |
| 6 | PI's own context `structuredClone` per call (about 7%, grows with context) and its synchronous session appends (5%) | upstream | not done |
| 7 | Coalesce `meta` writes | 1.4% | not done |

Together items 2 and 3 took the eight-session case from 59.2 to 69.5 turns/min per session (+17%), the median
tool call from 66 to 44 ms and the engine's event-loop cycle from 101 to 80 ms; the solo case went from 159.3 to
174.8 turns/min. The machine was shared with other sessions' test runs, so treat the absolute numbers as +-10%.

**Caveats.** Headless Chrome ticks `requestAnimationFrame` at about 140 fps and composites in software, so the UI
numbers overstate what Electron with a GPU pays; the ranking, not the absolute figures, is the finding.
`will-change` and slower animation durations did not help. The pulse limit changes only the rail's running marks;
the active session's own spinner and every other indicator keep animating.

**Tools added** (all in `scripts/`): `perf-sessions.mjs --save-profile` keeps the engine's `.cpuprofile`;
`perf-callers.mjs <profile> <function>` prints the call paths into a hot function; `perf-ui.mjs --no-animations` and
`--css '<rules>'` switch animations off or inject a rule to measure what it costs, and it now lists the animations
that are running.

## What this did not verify

- **Browser rendering was not measured.** Headless Chromium needs named pipes, which the agent sandbox blocks,
  so the startup-to-first-paint and streaming-frame numbers could not be captured. The UI changes pass
  `svelte-check` (0 errors), the unit tests and `vite build`, but the throttled stream and the tray animation
  pause were not observed in a real window.
- **The integration suite was not run** (`verify` builds its engine with esbuild and boots it over process
  pipes). A manual end-to-end smoke test replaced it: compiled engine → READY in 0.36 s → `/api/state` 69 ms →
  scope + session → mock answer of 408 chars, with a warm-cache relaunch showing the model list in the first
  state.
- **Code blocks are unhighlighted while a message streams** and become highlighted when it ends. That is the
  intended trade, but it has not been looked at in a window.
- **The first session created within ~1.5 s of launch waits for the SDK** (5–15 s under load). The total is no
  worse than before — the same import happened before the window appeared — but the wait moved to the first
  send.
- **The PI import still blocks the engine's event loop** while it evaluates. It is scheduled 1.5 s after
  `READY` so the UI's first requests get through; a request that lands in the block waits for it.

## Still on the table

- Import PI's needed core modules instead of its barrel (or ask upstream for a lean SDK entry). That would cut
  the remaining 1–2 s + load-dependent stall, at the cost of depending on `dist/core/*` internals.
- Coalesce `text.delta` frames in the `EventHub` (16 ms). At eight busy sessions WebSocket writes are 6.6% of engine
  busy time, so this is the next engine item after the tool-declaration size.
- Highlight only known languages while streaming (`highlightAuto` tries many grammars), on top of the throttle.
- Move `GitHubHosts`' `gh` discovery off the boot path; it spawns a process while the engine starts.
- Virtualise very long threads; up to ~600 items the current list renders acceptably.

## Reproduce

```powershell
# engine boot (compiled): spawn → READY, 3 runs
node scripts/perf-boot.mjs
node scripts/perf-boot.mjs --sessions 200   # with a pre-populated store

# end-to-end: READY, state, session, answer (uses the mock provider)
node scripts/perf-smoke.mjs
node scripts/perf-smoke.mjs --reuse         # second launch uses the model cache

# the two hot loops
node scripts/perf-markdown.mjs              # streaming render cost
node scripts/perf-timeline.mjs 600          # tool result in a long thread

# many sessions: engine (needs the mock model) and UI (needs apps/desktop/dist and an engine on 8787)
node scripts/perf-sessions.mjs --sessions 8 --save-profile
node scripts/perf-ui.mjs --sessions 8 [--no-animations | --css '.ws-status.running{animation:none}']
```

The boot probe compiles the engine with `tsc` into `.tmp-perf/dist` and measures the compiled JS, which is what
packaging ships; it needs `.tools/node` (or `HOWLNESS_NODE`). It writes child output to files instead of pipes,
so it also runs where process pipes are restricted.
