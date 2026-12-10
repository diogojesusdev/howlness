# files-tab

## Goal
The "OpenSpec artifacts" tab is empty for most folders ("No capabilities in openspec/specs yet") even when an
active change has proposal, design, tasks and delta specs. Make the universal Artifacts tab the one place for files.

## Decisions
- Rename the tab **Artifacts → Files** and place it left of **Retro** (order: Sessions, Source control, Files, Retro, My Notes, Memory).
- Remove the **OpenSpec artifacts** tab. The "OpenSpec artifacts" button in the Change progress column opens Files instead.
- In Files, an OpenSpec folder gets a pinned section on top of the rail: the open change's documents (proposal, design,
  tasks, ...), its delta specs, and the main capabilities in `openspec/specs` when there are any. The tree stays below.
- Validate / Settings / Memory of the old tab stay reachable: a **Tools** button in the pinned section opens them in the
  Files main pane (the old store view, minus the Specs list, which the pinned section replaces).

## Steps
1. Artifacts.svelte takes `openspec` props (change id), loads the change detail + overview, renders the pinned section.
2. ScopePage: drop the tab, rename, reorder; ChangeProgressColumn button goes to `artifacts`.
3. OpenSpecStore: allow hiding the Specs section.

## Done
Verified in the running UI, landed on main.
