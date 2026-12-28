# ADR-0058: A session has one discardable side chat, a read-only copy beside it

- **Status:** Accepted
- **Date:** 2026-12-28
- **Sources:** the user's request and brainstorm answer in the session "Side chat for sessions" (2026-12-28); ADR-0049, ADR-0007, ADR-0048; `apps/engine/src/sessions.ts` (`startSideChat`, `keepSideChat`), `apps/engine/src/policy.ts` (`sideChatPreset`), `apps/desktop/src/lib/components/SideChat.svelte`

## Context

In a long session (a PR review, for example) a user wants to ask a quick question without adding it to the main
conversation: it would bloat the context and the history, and it costs the main session's cache. Starting a new
session works but lands in the workspace list, next to real work.

## Decision

- A session can have **one side chat**: a real engine session record with `sideOf=<parent id>`. It is left out of
  every list, of "Needs you" and of the workspace counts; the UI gets it from `AppState.sideChats`. It never writes
  into the main session's history. Its cost and tokens are its own and stay visible in its own header.
- It lives in the **right-side panel** as a tab of the existing side dock (ADR-0049), not in the Workspaces tab.
- It starts as a **copy (fork)** of the main session, or **blank**. A copy is the parent's settled timeline items
  plus a recap for the model (reason `side`, the same replay used when switching backend). The quote bar has
  "Quote in new side chat", which creates the copy and puts the selected text in the side chat's prompt box without
  sending it.
- Starting another one **replaces** the old one (the UI asks first only when the old one has been used).
- It is kept until closed, and persisted like any session, so it survives an engine restart. "Keep as a normal
  session" clears `sideOf` and the chat joins the workspace list with its full tools. It goes with its parent when
  the parent is deleted or cleared.
- It is **read-only by tool list**: the editing, shell, session-control and publishing tools are excluded, and a
  system-prompt line says so. It gets **no user-configured MCP servers** and no MCP gateway.
- Not offered for hook runs, side chats, shared (remote) sessions or drafts. A side chat cannot be exported or moved
  to another backend (keep it first).

## Why / alternatives considered

A fork keeps the context the question is about; "blank" is for a question that needs none. One per session keeps the
panel simple and the cost bounded. A real record reuses the whole chat view, model picker, cost and persistence.
Rejected: a transient in-memory chat (lost on restart, no cost line), a chat in the Workspaces list (the clutter
this avoids), and a hard sandbox (see below).

## Consequences

- The read-only rule is a tool-list restriction in the engine, in the spirit of ADR-0007: it is not a sandbox. On
  the Copilot backend the CLI's own MCP servers and CLI-level configuration cannot be excluded by us; only our tool
  list and `presetToolDenial` apply there. Anything that must truly not change needs a real boundary.
- A side chat cannot reach Jira, GitHub or other user MCP tools. Allowing them is a later decision.
- A change to which tools a side chat may use goes in `SIDE_CHAT_BLOCKED` (`policy.ts`).
