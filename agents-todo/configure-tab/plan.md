# Configure tab: plan

Move Skills, MCP servers and Agents out of Settings into a **Configure** tab (wrench icon, next to the
Settings button), add bulk import, surface the Copilot CLI's own resources with group toggles, and give every
resource enable / disable / remove controls.

## 1. Where things are today

| Area | Facts (file) |
|---|---|
| Tabs | `store.tab: 'harness' \| 'reviews' \| 'settings'` (`store.svelte.ts:68`); `TopBar.svelte` renders the tabs and the gear button; `App.svelte` switches pages. |
| UI | `SettingsPage.svelte` embeds `<Library kind="agent">`, `<Library kind="skill">` and `<McpServers>` (lines ~303-325). `Library.svelte` is shared by skills and agents; install is a single GitHub URL or one editor. |
| Skills | `engine/src/skills.ts`. Roots: project `.github/.claude/.agents/.pi`, user library (`paths.root()/skills`), `~/.agents/skills`, **`~/.copilot/skills`** (already scanned, but shown merged into "Your library"), builtin. Name-based, first root wins. Delete only inside library roots. |
| Agents | `engine/src/agents.ts`. Builtins (`BUILTIN_PRESETS`), user dir `paths.root()/agents`, project `.github/agents`. **`~/.copilot/agents` is not read.** |
| MCP | `engine/src/mcp.ts`. User `mcp.json` + project files. Already has `enabled`, `toggleMcpServer`, `deleteMcpServer`, trust for project entries, and **`importMcpServers({json})`** (`POST /api/mcp/import`, accepts `mcpServers` or a bare map). **`~/.copilot/mcp-config.json` is not read.** |
| Copilot on disk | `~/.copilot` (or `COPILOT_HOME`; helper `copilotHome()` in `copilot/host.ts:427`, currently private). Contains `agents/*.agent.md` (plus stray files such as a `.zip` and subfolders), `skills/<name>/SKILL.md`, `mcp-config.json` (`{ "mcpServers": {...} }`), `installed-plugins/` (symlinks and marketplaces), and `settings.json` with **`disabledSkills[]`**, **`disabledMcpServers[]`**, `enabledPlugins{}`. |

Consequence: skills from Copilot already work but are indistinguishable from user ones; Copilot agents and MCPs
are invisible; there is no per-resource disable for skills or agents at all.

## 2. Decisions to confirm (defaults chosen, change if you disagree)

1. **Howlness never writes into `~/.copilot` for enable/disable.** Disable state lives in a howlness file
   (`paths.root()/resource-state.json`). Copilot's `settings.json` is the CLI's own file and may be open in a running CLI;
   but we **read** `disabledSkills` / `disabledMcpServers` once to seed the initial state ("mirror Copilot's choice"), never after.
   Alternative: write through to Copilot's settings so both tools agree. Riskier, so not the default.
2. **Remove on a Copilot resource deletes the file in `~/.copilot`.** It is the user's data and affects the CLI too, so the
   confirm dialog says so. Offer **Disable** as the primary action and **Remove** as secondary.
3. **Copilot resources are live references, not copies.** Edits to `~/.copilot` show up on refresh; nothing is imported or duplicated.
4. **Plugins** (`installed-plugins/*`, `enabledPlugins`) are out of scope for v1: they bundle skills/agents/MCPs by their own manifest.
   Listed as a follow-up (section 8).
5. **Pre-installed howlness resources** (origin `builtin`) are shown read-only: no disable, no remove. Existing "edit keeps your copy / revert" stays.

## 3. Data model (`packages/protocol`)

Add `'copilot'` to `AssetOrigin` (today `builtin | user | project`) and to `McpOrigin`. Add to `SkillInfo`, `Preset`, `McpServerInfo`:

```ts
disabled?: boolean;        // effective state after resource-state.json
removable: boolean;        // false for builtin
toggleable: boolean;       // false for builtin
group?: string;            // 'copilot' | 'user' | 'project' | 'howlness' for the UI headers
```

New wire types: `BulkImportRequest/Result`, `ResourceStateRequest`, `ResourceGroupToggle`.

Since this touches `packages/protocol`, the worktree for the implementation must be created with `--install` (AGENTS.md 1.1).

## 4. Engine

### 4.1 Resource state (new `engine/src/resource-state.ts`)
- File `paths.root()/resource-state.json`: `{ skills: {disabled: string[]}, agents: {...}, mcp: {...}, seededFromCopilot: boolean }`.
  Keys are stable ids: skill name, agent id, MCP name, namespaced by origin (`copilot:name`) so a user skill and a Copilot skill with the same name toggle independently.
- First read seeds from Copilot `settings.json` `disabledSkills` / `disabledMcpServers` (try/catch; the file may be absent or locked), then sets `seededFromCopilot`.
- API: `isDisabled(kind, origin, id)`, `setDisabled(kind, origin, ids[], disabled)`, `forget(kind, origin, id)` (on remove).
- Atomic write via the existing `writeJson` in `store.ts`.

### 4.2 Copilot discovery (new `engine/src/copilot/resources.ts`, exports `copilotHome()` moved out of `host.ts`)
- `copilotSkillRoot()` = `<home>/skills`, `copilotAgentDir()` = `<home>/agents`, `copilotMcpFile()` = `<home>/mcp-config.json`.
- Returns `{ found: boolean, home, counts }` for a status chip in the UI ("Copilot CLI found: 30 skills, 7 agents, 5 MCP servers").

### 4.3 Skills (`skills.ts`)
- Split `sharedUserSkillRoots()` so `~/.copilot/skills` gets `origin: 'copilot'` (keep `~/.agents/skills` as `user`).
  Check every `origin === 'user'` consumer first (`saveSkill` shared-folder branch, `deleteSkill` allow-list, `listSkills` override flag).
- `listSkills` marks `disabled` from resource state but **still returns disabled skills**, so the UI can list them.
- **Disabled skills are dropped after PI loads them**, not by rebuilding folders: `DefaultResourceLoader` takes a `skillsOverride` hook (verified in PI 1.8.0), and `sessions.ts` filters out `disabledSkillFiles(cwd)`. `forceSkillPrompt` skips disabled skills. No junction staging needed (this replaced the original spike).
- Bulk install: `installSkillFiles(files[])` (section 4.6).

### 4.4 Agents (`agents.ts`)
- Add `copilotAgentDir()` as a fourth source, `origin: 'copilot'`, id `copilot:<stem>` (same pattern as `project:`), so ids never collide with builtins.
- Tolerate Copilot's frontmatter differences: `tools` lists with Copilot names (already mapped by `TOOL_ALIASES`), unknown keys ignored, skip non-`.md` files (`.zip`) and subfolders.
- `listAgents` returns disabled ones with the flag; the agent picker (`Pickers.svelte`, `getAgent`) filters them out. A session already using a disabled agent keeps running; new sessions cannot pick it.
- `deleteAgent` extended to the copilot origin.

### 4.5 MCP (`mcp.ts`)
- `loadEntries` adds `{ file: copilotMcpFile(), origin: 'copilot' }` **before** user so user/project entries win on name clashes.
- Copilot entries follow the same trust rule as project files (a hash-confirmed trust prompt) because howlness would otherwise start processes defined in a file it does not own. UI: a single "Trust all Copilot servers" button that stores each hash.
- `enabled` = config `enabled` AND not disabled in resource state AND trusted. `toggleMcpServer` for a Copilot entry writes resource state, not the Copilot file. `deleteMcpServer` for Copilot removes the key from `mcp-config.json` (after confirm).
- Do not rewrite Copilot's file on read; `serversOf` currently migrates bare maps on write, so skip that for the copilot origin.

### 4.6 Bulk import routes (`main.ts`)
| Route | Body | Result |
|---|---|---|
| `POST /api/skills/bulk` | `{ cwd, target, overwrite, items: [{ relPath, content }] }` | `{ installed[], skipped[], errors[] }` |
| `POST /api/agents/bulk` | same shape | same |
| `POST /api/mcp/import` (extend existing) | `{ json, target, overwrite, onlyNames? }` | per-server `{ name, status: added \| replaced \| skipped \| invalid, error? }` |
| `POST /api/resources/toggle` | `{ kind, origin?, ids?: string[], all?: true, disabled }` | updated state; `all` + `origin: 'copilot'` is the group toggle |
| `DELETE /api/skills/:name`, `/api/agents/:id` | existing, now accepts the copilot origin | |

Rules:
- Each item is processed independently; one bad file never aborts the batch. The response lists every outcome so the UI can show a table.
- Name collisions are reported as `conflict`, then the UI offers "Replace all" / "Skip all" (resend with `overwrite`).
- Limits: max 200 files, 1 MB per file, 10 MB total; reject binary content; run through `assertAssetName`/`assertInside`.
- **Skill upload shapes:** (a) several `SKILL.md` files, (b) whole skill folders (with `references/`, scripts), (c) a `.zip`. Folder upload uses `<input webkitdirectory>`; zips are unpacked in the renderer (a small dependency such as `fflate`) so the engine only ever receives plain text files. Group by the folder containing `SKILL.md`; a file with no folder takes its name from frontmatter.
- **Agent upload:** many `*.agent.md` / `*.md` files at once; a `.zip` unpacked the same way.
- Secret check: reuse the existing secret-scan used for `SecretWarning` on uploaded contents before writing.

## 5. Desktop UI

### 5.1 Shell
- `store.tab` becomes `'harness' | 'reviews' | 'configure' | 'settings'`.
- `TopBar.svelte`: new icon button **before** the gear, `Icon name="wrench"` (confirm the icon exists in `Icon.svelte`'s set; add it if not), title/aria-label "Configure". `go()` accepts `'configure'`.
- `App.svelte`: `{:else if store.tab === 'configure'} <ConfigurePage />`.
- `SettingsPage.svelte`: remove the three sections and their derived items; leave a one-line pointer "Skills, agents and MCP servers moved to Configure".

### 5.2 `ConfigurePage.svelte` (new)
Three sub-tabs: **Skills · Agents · MCP servers**, each with a count and a "N disabled" badge. A top strip shows the Copilot CLI status chip and the active folder.

Inside each sub-tab, resources are grouped with collapsible headers:

```
[Copilot CLI · 30]   (•) enabled 28 / disabled 2     [ Enable all ] [ Disable all ]
   row: [toggle] name · description        [Edit] [Remove]
[Your library · N]   [ Enable all ] [ Disable all ]
[This folder · N]
[Howlness · N]       read-only, no toggle, no remove (lock icon + tooltip)
```

- Per-row toggle, per-group "Enable all / Disable all", search box, and a "show disabled only" filter.
- Bulk selection (checkboxes) is a stretch goal; the group toggle covers the requested use case.
- Remove always confirms; Copilot-origin confirm text states that the file in `~/.copilot` is deleted for the CLI too.
- Reuse the existing editor panel from `Library.svelte`; refactor `Library.svelte` into `ResourceList.svelte` (grouping, toggles, search) + `ResourceEditor.svelte` (the existing edit/save/revert) rather than copy it a second time.

### 5.3 Bulk upload components
- **`BulkDropZone.svelte`**: drop area + "Choose files" + "Choose folder" buttons; reads files in the renderer (`FileReader` / `webkitGetAsEntry` for dropped folders), unpacks zips, builds the `items[]`.
  In the Electron window, verify that drag-and-drop of folders and the folder picker work under the `app://howlness` CSP (AGENTS.md calls this out explicitly). If drag-drop of folders is flaky, fall back to the picker.
- **`ImportReview.svelte`**: preview table before writing: one row per detected resource with name, description, status (new / will replace / invalid + reason), a per-row checkbox, target selector (Your library / This folder), then **Install N**. Shows the per-item result after.
- **`McpImport.svelte`** (inside the MCP tab): textarea + "Load .json file(s)" button. Accepts: `{"mcpServers":{...}}`, a bare `{ name: {...} }` map, a single server object plus a name field, and multiple files at once (merged). Parses client-side first for instant feedback, then reuses the same `ImportReview` table (each server listed, conflicts flagged, invalid ones explained). Reuse `importMcpServers`; extend it to return per-server statuses instead of throwing on the first failure.
- A **"Import from Copilot CLI"** shortcut is not needed: Copilot resources appear automatically as a group.

### 5.4 Store (`store.svelte.ts`)
- `refreshLibrary()` already loads skills/agents/mcp; add `resourceState` and `copilotStatus`; add `toggleResource(kind, ids|all, disabled)` with optimistic update + rollback and a toast on error.
- `store.presets` consumers (agent pickers in `Pickers.svelte`, `ScopeRail.svelte`) must hide disabled agents; skills pickers hide disabled skills.

## 6. Tests

Engine unit tests (vitest, alongside `test/agents.test.ts`, `test/mcp.test.ts`, skills tests):
- `COPILOT_HOME` pointed at a temp fixture (the helper already honours it) containing agents, skills, `mcp-config.json`, `settings.json` with `disabledSkills`/`disabledMcpServers`.
- Discovery: copilot origin assigned; precedence (project > user > copilot > builtin); stray `.zip`/folders in `agents/` ignored; missing home is a clean "not found".
- Resource state: seeded once from Copilot settings, never re-read; group toggle flips every item of one origin only; remove forgets state.
- Disabled skills absent from `skillPaths` staging dir and from `forceSkillPrompt`; disabled agents not selectable; disabled MCP not in `sessionMcpConfig`.
- Builtins: toggle and delete both rejected (403/400) at the API, not just hidden in the UI.
- Bulk: partial failure, collisions with/without overwrite, path traversal (`../x`), oversized batch, secrets, zip-unpacked paths, name from frontmatter.
- MCP import: multi-file merge, bare map vs `mcpServers`, `type: "local"`, one invalid entry among valid ones.
- Copilot file never modified by toggle (assert mtime/contents unchanged) and modified only on explicit Remove.

UI: Playwright e2e (`npm run test:e2e`) for: open Configure from the wrench, group "Disable all" for Copilot then re-enable, upload three skill files at once, paste a two-server MCP json. Then `ui_*` tools and a screenshot check, and **a pass in the Electron window** (`npm run app`) for the file/folder pickers and drag-and-drop.

## 7. Build order (each step lands separately via `node scripts/worktree.mjs land`)

1. **Protocol + resource state** — origin `'copilot'`, new fields, `resource-state.ts`, tests. Worktree with `--install`.
2. **Copilot discovery** — `copilot/resources.ts`, agents + MCP + skills read Copilot, `listX` return `origin: 'copilot'`. No UI change yet; Copilot items just appear in the existing Settings lists. Tests.
3. **Disable enforcement** — spike the junction staging dir for `skillPaths`; wire disabled filtering for agents, skills, MCP in session start. Done with `skillsOverride`.
4. **Bulk + toggle API** — `/api/*/bulk`, `/api/resources/toggle`, extended MCP import, limits and secret scan. Tests.
5. **Configure tab shell** — wrench button, `store.tab`, `ConfigurePage` with the three lists moved over (refactor `Library` into list + editor), Settings sections removed. Pure move, no new behaviour.
6. **Grouping + toggles + remove** — group headers, per-row toggle, Enable/Disable all, builtin locked, confirms.
7. **Bulk upload UI** — drop zone, zip unpacking, review table, MCP json import.
8. **Polish + e2e + Electron check** — empty states ("Copilot CLI not found"), docs: README section and `docs/PLAN.md` entry.

Steps 1-4 are engine-only and can run as one session; 5-7 are UI and depend on 4. Only 5 and 7 touch the same components, so they should not run in parallel.

## 8. Risks and open questions

- **Copilot backend sessions** (`backend === 'copilot'`): the CLI itself decides which skills/MCPs it loads from its own settings, so howlness's disable state affects only howlness-run (PI) sessions unless we also pass the disabled lists in `session/new`. Needs a decision: for v1 the UI says "applies to howlness sessions"; write-through to Copilot settings is the follow-up if wanted.
- **Trusting Copilot MCP servers** runs commands from a file we do not own; keep the trust-by-hash gate, even though it adds a click.
- **Windows specifics:** `~/.copilot` can live under OneDrive-redirected profiles; symlinks in `installed-plugins` point outside the folder, so never recurse through them.
- **Plugins** (`installed-plugins`, `enabledPlugins`): follow-up. Same group UI, one more origin.
- Name collisions across origins (same skill in Copilot and in your library) resolve by precedence; the losing copy is shown greyed with "shadowed by ...".
- Zip dependency (`fflate`, ~8 KB, no transitive deps) is the only new package.

## 9. Out of scope

Editing Copilot's `settings.json`, plugin management, marketplace browsing, syncing disabled state back to the CLI, bulk selection checkboxes beyond group toggles.

## Progress

- [x] Step 1-3 (engine): protocol types, `resource-state.ts`, `copilot/resources.ts`, Copilot origin in skills/agents/MCP, disable enforcement, `GET /api/copilot/resources`, `POST /api/resources/toggle`. Tests in `apps/engine/test/configure.test.ts`.
- [x] Step 4: bulk routes (`POST /api/skills/bulk`, `/api/agents/bulk`, `/api/mcp/import` with `jsons`); tests in `bulk-import.test.ts`. Not done: secret scan of uploads.
- [x] Steps 5-7: Configure tab, groups, toggles, remove, bulk upload, MCP multi-import (checked in browser dev server only).
- [ ] Step 8: full `npm run verify` is NOT green yet (see below); Electron window check not done; e2e not written.

## Done when

- The wrench Configure tab holds Skills, Agents and MCP servers, and Settings no longer does.
- Several skill or agent files, a folder or a zip install in one go; pasted MCP JSON adds several servers at once; one bad item never blocks the rest.
- Copilot CLI skills, agents and MCP servers appear in their own group, with Enable all / Disable all, and nothing is written to `~/.copilot` unless the user removes an item.
- Every non-howlness resource can be disabled, enabled and removed; howlness's own cannot.
- `npm run verify` passes, and the Electron window was checked for the pickers and drag-and-drop.
