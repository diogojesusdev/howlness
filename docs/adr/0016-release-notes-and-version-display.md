# ADR-0016: Release notes come from GitHub releases; source builds show the latest published version

- **Status:** Accepted (where the version and its release notes sit: superseded by ADR-0033)
- **Date:** 2026-12-19
- **Sources:** [`docs/DISTRIBUTION.md`](../DISTRIBUTION.md) "Publishing" (AI release notes); `.github/workflows/release.yml`; `docs/UX.md` "The app version carries its release notes"; user request 2026-12-19

## Context

The release workflow already publishes a GitHub release for every `vX.Y.Z` tag with Markdown notes. The TopBar shows
the engine's package version: a published `howlness-app` payload stamps the real release number into its
`package.json`, but a source checkout (dev server or Electron dev window) resolves its own `package.json` and shows
the 0.1.0 placeholder. The app had no way to read the notes of the version it is on, and a dev build's 0.1.0 looked
like a real version.

## Decision

- **The engine reads GitHub releases, publicly and cached.** `GET /api/releases/latest` returns the latest published
  release; `GET /api/releases/notes?version=X.Y.Z` returns one release (`version`, `tag`, `name`, Markdown `notes`,
  `url`, `publishedAt`) from the public GitHub API of `diogojesusdev/howlness`, without a token. The service caches the
  latest release for 10 minutes and each version's notes for the engine's life; errors are turned into one actionable
  sentence (not published yet, GitHub rate-limited, unreachable).
- **A source checkout shows the latest published release's version.** `AppState.devBuild` tells the page its version
  is the 0.1.0 placeholder; the page then shows the latest release's version instead (falling back to 0.1.0 when
  GitHub cannot be read). A published payload (`howlness-app` / `howlness-app-copilot`) keeps its own version.
- **The TopBar's version label carries the release notes.** A small `Release notes` text under the version opens a
  modal showing the notes of the version the app shows, rendered as Markdown, with a link to the GitHub release. It is
  present on both npm payloads and source checkouts.

## Why / alternatives considered

Using GitHub releases keeps one source for the published version number and its notes; the repo is public, so the
app needs no GitHub CLI, login or stored token for every user. Reading the latest release for a source checkout gives
dev builds the real released version without a bump commit on every release (ADR-0012). The unused alternatives were
showing the 0.1.0 package placeholder (wrong on dev builds), reading npm for the version and GitHub only for the
notes (two sources that can briefly disagree), or embedding the notes in the payload (they are only written after
publish, and old versions' notes would be frozen). No reason was recorded beyond the user's 2026-12-19 request.

## Consequences

- A dev build needs GitHub once to know its version; offline it falls back to 0.1.0 and the dialog explains the error.
- The anonymous GitHub API limit (60 requests/hour per IP) applies; engine caching keeps normal use far below it.
- The release-notes job creating the GitHub release after `publish` is what makes a version's notes available; a
  version whose notes are not published yet gets a "not on GitHub yet" message with a link to the releases page.
