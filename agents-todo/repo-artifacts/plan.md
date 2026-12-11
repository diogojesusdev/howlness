# Repo artifacts

## Goal

Clicking a design a Copilot session links (`files/icon-options.png`) fails with ENOENT: the Copilot CLI writes it to
its own session-state folder, and howlness resolves the link against the repo. Replace the per-session, text-only
artifacts with one **artifact collection per repo/folder**, kept in the app data folder (never in the repo), that
both backends publish to and the user can view, quote, edit and delete.

## Decisions (from the grilling)

- Kinds: Markdown, text, images, self-contained or interactive HTML. Anything else is stored and downloadable.
- One collection per registered scope; every session and worktree of the scope reads and writes it.
- Each artifact names the session that created it; it shows "orphan" once that session is deleted.
- No versions: the record keeps the last editor (user or AI, session, time). Writes quote an etag; a stale write is
  refused. Agents see when the user changed something.
- Quoting snapshots the text when sent; an `howlness:artifact/<id>` link opens the current contents.
- Deleting asks first; old links say "deleted". A Copilot `files/...` link that is not in the repo is recovered from
  the Copilot session-state folder into the collection, else clearly reported missing.
- UI: a repo-level **Artifacts** tab; the session panel is the same collection filtered to that session. The
  existing Files tab is unchanged.
- HTML runs in a sandboxed iframe from a signed, read-only engine URL: scripts allowed, no app or native access.
  External resources load (privacy risk accepted).
- Session instructions (PI and Copilot) say artifacts exist and to prefer them for concepts, mockups, prototypes and
  reports; real source changes stay files in the repo.

## Steps

1. Protocol: `RepoArtifact`, editor info, `artifacts` hub event per scope.
2. Engine: `repo-artifacts.ts` store under `<data>/repo-artifacts/<scopeId>/`, legacy per-session artifacts migrated;
   scope routes (list, read, raw, edit, delete, recover); signed preview route.
3. PI `publish_artifact` (content or path, any file) and read tools on the scope store.
4. Copilot: engine-hosted MCP endpoint (per-session token) with publish/list/read/update; capability on.
5. Link recovery for Copilot `files/...` links; `howlness:artifact/<id>` links.
6. Prompts: artifact guidance for both backends.
7. UI: Artifacts tab, session filtered panel, previews, edit with conflict handling, delete, quote.
8. Tests, `npm run check`, UI check.

## Done when

- The icon-options link opens the image in howlness.
- A Copilot and a PI session can both publish an artifact that shows in the repo Artifacts tab.
- Edit, quote, delete and stale-write refusal work; HTML previews run sandboxed.
