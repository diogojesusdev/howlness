# OpenSpec: MAI Workstation's change-progress layout, 1:1

## Goal

In an OpenSpec folder, the Sessions tab looks and works like MAI Workstation's OpenSpec workspace (commit `53c35e9` of
`pr-notifier`): the change's state is **always visible** in one "Change progress" column left of the chat, not behind a
tabbed side panel. The session rail stays the sidebar and keeps the change groups.

Decided with the user (2026-12-10):

- Full old layout: Change progress column | chat. The tabbed panel (Change / Code / Sessions / Store) goes.
- PBI/Jira pieces are adapted, not ported: cost in $ instead of credits, howlness's Repos/Prepare instead of the branch
  panels; Jira and Figma stay non-goals.

## Reference

The old app was run from a scratch copy of `53c35e9` against a copy of the user's data (auto-propose, automations and
toasts off) and compared at 1600×1000 with howlness `dev:fake` on a copy of the same specs worktree.

## Steps

1. `ChangeProgressColumn.svelte` replaces `OpenSpecPanel.svelte`, on the left of the chat: header "Change progress" with
   « (collapses to a strip, as MAI's `PanelStrip`), resizable, width remembered per folder.
2. Inside, MAI's order and markup (its CSS is already in `theme/workspace.css`): "CHANGE PROGRESS" title with
   📂 OpenSpec artifacts, change picker (howlness has several changes per folder), the step rail with cost, 💬 Q&A bubble,
   Open/Answer and ⋯; Next; the Apply lock; a **Code** row (repos, local/feature env, code reviews); a **Checks** row with
   MAI's tick-chips (☐/☑, ○ ✓ ↻, ↩ latest, Tick outdated, 🚀 Start N sessions, ⇉ Parallel / ↓ One by one, ▲▼, Edit
   prompt first, Clear); a folded **📄 Files N** row; the **Tasks** bar.
3. 💬 Q&A bubble per step: the questions answered during that step replace the chat until closed (MAI's `QuestionLog`).
4. Page tabs for OpenSpec folders: **OpenSpec artifacts** (specs, validation, settings, memory — what the panel's Store tab
   held) and **Retro** (questions, decisions and corrections of the selected change).
5. Scope header for OpenSpec folders: `OpenSpec · <label> <done>/<total>` tag and the store version tag, as MAI's title bar.
6. Sessions rail: grouped and organised as MAI's sessions sidebar (orchestrator first, launched sessions, needs-you first).

## Done when

- The Sessions tab of an OpenSpec folder shows the column with everything above, no panel tabs, in the browser and in
  the Electron window.
- Nothing the old panel offered is lost: specs, validate, settings, memory, the log, reviews, env and repos are reachable.
- `npm run verify` is green; e2e specs that drove the old panel are updated.
