# ADR-0081: Only unmistakable credentials are masked, locally, at the boundaries howlness controls

- **Status:** Accepted
- **Date:** 2026-12-29
- **Sources:** the user's request in the Workspace Master session (2026-12-29): no constant false positives, no extra cost or slowdown, no need for perfection, and the agent keeps working instead of being stopped; [ADR-0009](0009-secrets-never-in-the-repo.md); `docs/COPILOT-BACKEND.md` §7; `apps/engine/src/secrets.ts`

## Context

ADR-0009 masked only the values the user stored, so a credential the agent found by itself (a database URL in a
config file, an `Authorization` header in a `curl -v` log) reached the model and the timeline unmasked. The user
wants that closed without blocking tools, without model calls or network checks, and without masking ordinary text.

## Decision

- **Mask only high-confidence fragments**, by pure local string and regex work: the password in a database or broker
  URL (`mongodb`, `postgres`, `mysql`, `redis`, `amqp`, `mssql` and similar), `Authorization` / `Proxy-Authorization`
  Bearer or Basic values, `X-Api-Key`, PEM private key blocks, tokens with an unmistakable prefix (`ghp_`,
  `github_pat_`, `sk-or-`, `sk-ant-`, `sk-proj-`), and `password` / `client_secret` / `api_key` / `access_token`-style
  assignments with a real-looking value. The rest of the output (host, path, database, error text) is kept.
- **Placeholders, variable references (`$VAR`, `${VAR}`, `%VAR%`), plain words and code expressions are left alone.**
  A cheap trigger check skips every pattern on ordinary output; text longer than 400 000 characters (base64 images) is
  not scanned.
- **A discovered value is masked and forgotten.** It is never added to the secrets store.
- **Where it runs:** before the model on the paths howlness controls (every PI tool result, and every answer or error
  of howlness's own MCP tools for Copilot sessions, including `mcp_call_tool`), and on the way out (events, the
  timeline on disk, background and terminal output), where it runs even when no secret is stored.
- **Masking never blocks a call.** The agent gets `***NAME***` (stored) or `***REDACTED***` (discovered) and keeps
  going with `$NAME`, an authenticated tool or MCP server, or `ask_user_secret`.
- **Copilot CLI's own tools stay enabled.** Their output reaches Copilot before howlness sees it, so it is masked
  only on the way out; this is documented in `docs/COPILOT-BACKEND.md` §7, and sensitive work should use howlness's tools.

## Why / alternatives considered

- Blocking or asking on every suspect value, or scanning with entropy or a model, would stop the agent, cost tokens
  and flag ordinary identifiers. Rejected by the user's constraints.
- Disabling Copilot's native tools would close the pre-model gap but removes the tools users rely on. Rejected.

## Consequences

- Unprefixed tokens, bare passwords and credentials in formats not listed here are still not masked: this is a
  safety net, not a guarantee, and ADR-0009's rule (never put secrets in output) still applies.
- A value that looks like a credential in a log (a `password=` with a 8+ character literal) is masked even if it was
  harmless; the marker is visible, so the agent can still read the rest.
