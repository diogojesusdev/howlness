# ADR-0111: A background Sessions Tracker groups active sessions across workspaces at the top of Ctrl P

- **Status:** Accepted
- **Date:** 2026-12-30
- **Sources:** design session with the user (grill, 2026-12-30); `docs/SESSION-TRACKER.md`; `apps/desktop/src/lib/components/CommandPalette.svelte`; ADR-0057, ADR-0103, ADR-0062, ADR-0058

## Context

The user runs many sessions at once, across workspaces, OpenSpec changes, PR reviews, leads and backends. Ctrl+P lists
sessions as one flat newest-first group, which says nothing about what a session is for or which sessions belong
together; the rail groups sessions only per scope (OpenSpec by change, leads, PR reviews by Jira key). The user asked
for a top-level, low-cost agent that runs in the background on all backends, uses a model configured in the settings
for that backend, groups sessions that share a common goal with one short description per goal (and optional
subgroups), and shows the result on top of Ctrl+P so it is easy to remember what the sessions are doing and to jump to
any of the related ones.

Most of the grouping facts already exist on the session records (`openspec`, `reviewId`/`groupId`, `launchedBy`,
lead roles, state, goal status, `lastResult`); the rest is naming and clustering, which a cheap model can do. The
auto-approval classifier (ADR-0057) already shows how a background model call is configured per backend, called
outside a session, and paid for through the per-backend daily ledger (ADR-0103).

## Decision

- **An engine-side, invisible tracker.** A `session-tracker` module keeps the map in
  `<dataDir>/session-tracker.json`, exposed to the UI as `AppState.sessionTracker` with a `session-tracker.changed`
  event and a refresh endpoint, so every window sees the same map. It is not a session: it is never listed, never
  chatted with, and never starts, messages, renames or archives anything. Groups are fully automatic — no manual
  rename, move or merge — and there is no MCP tool.
- **Tracked sessions:** the visible ones (not archived, not hidden hook/classifier/tracker runs, not side chats, not
  sub-agents), across all workspaces and backends. Only sessions with activity in the last 4 hours (created, received a
  message, or a turn ended) or currently working or waiting on the user appear in the palette block; archived and older
  sessions drop out, and older ones stay reachable by typing in normal search.
- **Anchors first, the model fills and names.** Sessions sharing an OpenSpec change, a Jira item/PR review group or
  one Workspace Master request stay in one goal; a shared workspace alone is only a hint. One batched model call
  receives only short facts (title, emoji, workspace/repo, change and stage, Jira/review, lead, goal status, state,
  the one-line last result, last activity time and the previous grouping) — never conversation text — and returns
  goals with a short sentence-case description, optional subgroups and session assignments. Remaining sessions are
  clustered by topic; a lone one gets its own one-session goal. The engine validates the answer: anchored ids are never
  split across top-level goals, unknown ids are dropped, a forgotten session stays in its anchor or gets its own goal.
- **One setting per backend, like Auto approval.** Settings → Models → Sessions Tracker has Model (default Auto = the
  backend's fastest good model), Effort (default low) and a switch (on by default), stored per backend
  (`Settings.sessionTracker`) and shown for the backend the app is currently set to. The tracker calls only the app's
  active backend: on PI a plain completion with no tools, on Copilot a hidden temporary session removed after the
  answer. A configured model that is no longer offered or allowed falls back to the fastest, with the same warning as
  Auto approval. Its cost is recorded in the per-backend daily ledger (ADR-0103) and counts in today's spend.
- **Refresh:** session changes (created, renamed, messaged, turn ended, archived/deleted, state change) schedule one
  refresh after about 45 s of quiet; one call runs at a time. Opening Ctrl+P shows the cached grouping and asks for a
  refresh when it is stale (a tracked session changed since, or the result is older than about 15 min). Timeouts are
  about 15 s on PI and 30 s on Copilot. Fail-soft: the last good grouping stays; before the first answer, or after
  failures, the engine builds structural groups with plain labels (change name, Jira key, lead request, single session
  title). No error popup.
- **Ctrl+P:** with the box empty, a **Sessions Tracker** block sits on top, above Do, in place of the Sessions group
  (Do, Workspaces, Go to and Settings stay below). Goals are expanded by default and ordered needs-you, working, then
  recently active; goals whose sessions are all done sink and are marked done. Enter or click on a goal row folds or
  unfolds it; subgroup labels are quiet headings; a session row opens that session. While typing, the block hides and
  the normal search covers every non-archived session and item, with each goal's description added as search words to
  its sessions. With the tracker switched off or with no result yet, the palette looks as it did before.
- **Naming:** the block heading and settings row are "Sessions Tracker"; one entry inside it is a goal, described by
  its short phrase. This avoids overloading a session's own goal (`set_goal`).

## Why / alternatives considered

The user chose each point in the design questions: structure first over free re-clustering on every refresh (cheaper,
stable, matches how they think); short facts only over conversation text (privacy and cost); change-triggered debounced
refresh over a fixed timer or waiting on an open palette (fresh enough without paying when nothing changes or making
the palette wait); fully automatic over manual corrections or user-managed goals; a separate cross-workspace view over
reusing the rail's groups or changing the rail; the 4-hour window over showing everything; an invisible helper with its
cost in today's spend over a visible lead-like session or hidden cost; anchors first with workspace as a hint over
same-workspace-always-one-goal (unrelated sessions in one repo are common); goals expanded at first over folded; and
Enter folding a goal over jumping to its most relevant session.

## Consequences

- One extra cheap model call per burst of session changes on the active backend; its spend appears in the top bar's
  today spend like any other background call.
- The palette's empty view lists only the last 4 hours under goals; older sessions are found by typing. Replacing the
  Sessions group while empty avoids showing every session twice.
- Grouping quality depends on the model and on session metadata; a wrong grouping is corrected by the next refresh,
  not by hand. Labels can change when a group's membership changes; the previous grouping is passed to keep names
  stable while the facts stay the same.
- Without a model on the active backend, or when switched off, the tracker silently falls back to structure-only
  groups or to the old palette.
- Changing the 4-hour window, the debounce, the stale window, the timeouts or adding manual controls needs a new
  decision. The full design is in `docs/SESSION-TRACKER.md`.
