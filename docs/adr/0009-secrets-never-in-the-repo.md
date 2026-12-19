# ADR-0009: Credentials are OS-encrypted or from the environment and never enter the repo

- **Status:** Accepted
- **Date:** 2026-12-09 (D6 revised; E4)
- **Sources:** `docs/PLAN.md` §1 D6; `docs/PLAN.md` §13 E4 (2026-12-09); `docs/PLAN.md` §6 Security; [`AGENTS.md`](../../AGENTS.md) §4; commit `b7e641ed` (2026-12-17, `ask_user_secret`)

## Context

howlness needs provider keys (OpenRouter, DeepSeek) and user secrets for sessions, on a shared developer machine
where the repository is used by sessions and CI. Under Tauri the key lived in the Windows Credential Manager; the
Electron migration (D6 revised 2026-12-09) changed the store to Electron `safeStorage`.

## Decision

- **The OpenRouter key lives OS-encrypted in the app data folder** (Electron `safeStorage`, written to
  `openrouter-key.bin`; E4: the Credential Manager entry is not migrated, so the key is entered once after
  upgrading) **or in `OPENROUTER_API_KEY`** in the environment (the same pattern for the DeepSeek key).
- **Secrets never enter the repo.** `.env*` and `secrets.local.json` are ignored. Never commit a key, a token or a
  log. Never print, echo or write a secret into a message, file or test output.
- The engine's API token is loopback-only (127.0.0.1, bearer token) and never logged. Path endpoints keep a path
  sandbox on the scope root and deny `.env`, `.git/config` and key material.
- Secret **values** live in the app-owned data folder (or the secrets store), outside every repo, and are given to
  sessions as environment variables (`$NAME`); the registry keeps names only, and engine → UI text and the session
  timeline on disk are redacted. When an agent needs a new secret, it asks with `ask_user_secret` and the user types
  it into the card — the value never passes through the agent.

## Why / alternatives considered

A key in the repo or a log would leak with the first push or pasted log; the repo is used by parallel sessions and
`release.yml`. Electron `safeStorage` replaced the Credential Manager with the shell rewrite (E1/D6): one platform
store, handled by the shell the app already has. Plaintext in `settings.json` was not an option.

## Consequences

- After upgrading from the Tauri build the user re-enters the key once (E4); nothing migrates it automatically.
- Anything that saves or displays provider responses, env dumps or logs must assume it may carry a secret and the
  redaction layer is the last line, not the first: code must not put secret values into `settings.json`, a commit,
  a test fixture or an error message.
- `NPM_PUBLISH`/release CI holds no npm token (trusted publishing, [ADR-0012](0012-npm-launcher-and-editions.md)).
