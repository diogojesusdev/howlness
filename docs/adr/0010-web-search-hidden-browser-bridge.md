# ADR-0010: Web search is a keyless chain through a hidden shell browser, never the user's profile

- **Status:** Accepted
- **Date:** 2026-12-13
- **Sources:** `docs/PLAN.md` §13 W1–W6 (2026-12-13); `apps/engine/src/web-search.ts`, `apps/desktop/electron/web-renderer.ts`, `apps/desktop/electron/web-bridge.ts`

## Context

`web_search` originally queried DuckDuckGo's HTML endpoint, which started answering "limiting automated searches" to
the engine after a few queries. Measured from the developer machine on 2026-12-13 (W1): DuckDuckGo (HTML and lite)
answers HTTP 202 to a script, Brave 429, Mojeek a captcha, Startpage an Anubis proof-of-work page, Google a
JavaScript wall, and Bing answers 200 with a full page of irrelevant results. Only a real browser passes the bot
checks (W2).

## Decision

- **Search is a chain of engines**, not one: keyed API engines first, then Startpage, Bing, DuckDuckGo, Mojeek and
  Wikipedia last (`apps/engine/src/web-search.ts`); every answer must mention a word of the query or the engine counts
  as blocked (W1). Keys are optional: `BRAVE_SEARCH_API_KEY` or `TAVILY_API_KEY` (also from the secrets store) puts an
  API engine first; search stays keyless by default (W6).
- **The shell owns a hidden `BrowserWindow`** in an in-memory partition of its own — no cookies or history of the app
  or the user's browsers, sandboxed, no Node, no downloads, permissions, pop-ups, images or local-network requests —
  loaded on demand and closed after a minute idle (W2). **Never the user's Chrome profile**: that would hand a script
  their logins.
- **The engine reaches it over a loopback HTTP bridge** (`web-bridge.ts`: bearer token, Host and Origin checks,
  public hosts only) because the engine is a child process with no IPC; the bridge address and token travel in the
  engine's environment and are read and deleted at start (`web-render.ts`) so shells it starts never see the token.
  The window only returns HTML; the engine parses it, so parsers are unit-tested without Electron (W3).
- **Without the shell** (plain browser dev server) there is no bridge: engines that need a browser are skipped and the
  others are read over HTTP — today usually Wikipedia, with a clear error otherwise (W4).
- **Staying unblocked:** one search at a time, a gap per engine, a ten-minute cache and a circuit breaker per engine
  (a block takes it out for 1 min doubling to 15; two plain errors for 20 s doubling to 5 min); a search that finds
  every engine cooling down fails at once and says what it tried and what to do instead (W5).

## Why / alternatives considered

The measurements left no keyless HTML endpoint that a script could use; only a real browser passes. The user's own
Chrome profile was rejected as a security hole. One keyed engine was rejected because search must work with no key
configured.

## Consequences

- Browser-based engines exist only in the Electron shell; the browser dev server gets a reduced search (documented in
  the error).
- Any change to the bridge, the partition or the token env hand-off touches the security boundary of the shell and
  needs a look in the desktop window ([ADR-0002](0002-never-touch-the-running-app.md)).
- A new engine is an entry in the chain plus its parser; the circuit breaker and cache are shared.
