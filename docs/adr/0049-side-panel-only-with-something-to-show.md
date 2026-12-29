# ADR-0049: The side panel appears only when it has something to show

- **Status:** Accepted (superseded in part by ADR-0077 and ADR-0098)
- **Date:** 2026-12-26
- **Sources:** user report of 2026-12-26 ("The session artifacts tab seems to always show when i open a session. I don't like that!") and their choice to hide the empty panel until the session has something to show; commit `5f515187` gave the Session artifacts tab its unconditional place in every workspace; `61b14436` and `5e45edc7` are the earlier state.

## Context

Commit `5f515187` made the Session artifacts tab unconditional and had every workspace render the side panel, so a plain folder whose session published nothing opens a panel dedicated to an empty "Nothing published yet" state. That takes the width of the chat and repeats on every session the user opens. Before `5f515187`, the panel appeared only when a workspace was an OpenSpec root or an artifact made it worth showing (first a session's artifact, later any artifact of the workspace).

## Decision

- The side panel is rendered only when it has at least one tab; with no tabs there is no side dock, no divider and no collapsed strip, and the chat takes the width.
- In a folder workspace the panel appears when the open session has something in its Session artifacts tab: an artifact this session published, or one asked to open in the panel (a publish that asks to be shown, a link in the chat, or a focus request from another session). Artifacts of other sessions in the workspace do not show the panel in this session; the Workspace artifacts view keeps listing every artifact of the workspace.
- In an OpenSpec workspace the panel stays for OpenSpec Overview and All changes. The Session artifacts tab joins them only under the same condition as above, and disappears when the session has nothing for it.
- The remembered open state and picked tab still apply once the panel appears: a workspace the user collapsed comes back collapsed, not open.

## Why / alternatives considered

- The user chose hiding the empty panel over keeping it open with an empty state (the previous behaviour) or showing it whenever the workspace has any artifact (which would still show an empty Session artifacts tab in every session that published nothing).
- Keeping the panel always present was rejected because the empty state is noise in a folder workspace and costs the chat width on every session.

## Consequences

- Nothing in the side panel may assume the panel is always mounted: it is mounted when the workspace page is shown and decides for itself whether to render the dock. The `SideDock` moved inside `RightPanel.svelte`, behind the check that there is an active tab.
- The Session artifacts empty state and `workspaceArtifactCount` are gone: the tab exists only with something to list.
- A publish in a folder workspace brings the panel and its tab back through the existing pending-artifact and focus path.
- Reversing this (showing the panel in every workspace again) needs a new ADR.
