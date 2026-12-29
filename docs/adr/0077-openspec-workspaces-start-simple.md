# ADR-0077: An OpenSpec workspace opens on one question, then on All changes, with one next step per change

- **Status:** Accepted (superseded in part by ADR-0082 and ADR-0098)
- **Date:** 2026-12-29
- **Supersedes in part:** ADR-0037 (OpenSpec Overview as the first tab) and ADR-0049 (the panel is always there in an OpenSpec
  workspace)
- **Sources:** user picks in conversation (2026-12-28) on the OpenSpec walkthrough of 2026-12-28;
  `apps/desktop/src/lib/openspec/firstStart.ts`, `changeNow.ts`, `stageLines.ts`, `validity.ts`, `rightPanel.ts`,
  `apps/engine/src/features/openspec/next-candidates.ts`, `prompt.ts`, `jira-use.ts`

## Context

Two changes were run end to end as someone used to a command line. An empty workspace showed about thirty controls and no
message box. The Overview offered five steps at once, sometimes the wrong one first because GitHub had not answered yet. Lists
moved while they were read, stage names were never explained, and "where do things stand?" got a different answer each time.

## Decision

- **Nobody worked here yet:** the Workspace Master's chat asks "What do you want to change?". The side panel, the change
  picker and the other views come with the first change or turn; until then the views are in More.
- **Then All changes is the first tab** of the side panel. OpenSpec Overview stays the change graph, one tab away.
- **The Overview says one line and offers one button.** The rest is in "Other steps". The order is the same everywhere:
  waiting for the user, running, merge conflict, review comments, failing checks, next stage.
- **Lists keep the order things were made in**, in the rail and in All changes.
- **A stage carries one plain sentence** wherever it can be started, and `openspec validate` is a badge on the change.
- **Status answers have a fixed shape:** what needs the user, then per change Done, Waiting for you, Next.
- **Jira is optional.** Its absence is a warning only when a workspace's own changes or config show that the team uses it.

## Why / alternatives considered

The user refused hiding rail rows behind the Change Master (it does not look clickable), a short route for small changes, and
every redesign of the repo and runbook area: those stay as they were.

## Consequences

Someone who wants a step that is not the first one opens a menu. A new view for OpenSpec workspaces must say whether it belongs
before the first change.
