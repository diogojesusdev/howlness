# Sessions Tracker

A small helper inside the engine that watches the sessions the user can see and keeps a short map of what they are
working on: sessions grouped into **goals** (with optional **subgroups**), each goal named by a short phrase, shown at
the top of Ctrl+P so the user remembers what each session is doing and can jump to any related one.

Decided with the user on 2026-12-30 (ADR-0111). It is not a session: the user never chats with it and it never
changes a session. It is one cheap model call per refresh, on the backend the app is currently set to.

## 1. Decisions

| # | Question | Decision |
|---|---|---|
| T1 | Facts or model? | Anchors first: sessions of one OpenSpec change, one Jira item/PR review group or one Workspace Master request stay together. A shared workspace is only a hint. The model names each goal and its subgroups and clusters the remaining sessions. |
| T2 | What does the model see? | Short facts only: title, emoji, workspace/repo, change and stage, Jira/review, lead, goal status, state, the one-line last result, last activity time, plus the previous grouping. Never conversation messages. |
| T3 | When does it run? | After session changes, debounced (~45 s of quiet); one call at a time. Opening Ctrl+P shows the cached result and refreshes only when stale (a tracked session changed since, or the result is older than ~15 min). |
| T4 | Can the user correct it? | No. Fully automatic: groups refresh themselves and archived sessions drop out. |
| T5 | What ends up in the block? | Every visible session with activity in the last 4 hours (created, got a message, finished a turn), plus anything still working or waiting on the user. Archived sessions drop out. A session alone in its goal still gets a one-session goal. |
| T6 | Finished goals? | Shown while a session of theirs is in the 4-hour window; a goal whose shown sessions are all done/idle sinks below active ones and is marked done. |
| T7 | Model setting | Settings → Models → Sessions Tracker: one Model row, Effort and a switch. The row follows the backend the app is set to; each backend remembers its own choice (default Auto = fastest good model, effort low, on). Only the active backend is called. |
| T8 | Visible or invisible? | Invisible helper: no session listed anywhere; cost counts in today's spend like any other background call. |
| T9 | Relation to the rail? | A separate cross-workspace view in Ctrl+P only; the rail is unchanged. |
| T10 | Block behaviour | Empty box: Sessions Tracker block on top in place of the Sessions group, goals expanded, Enter on a goal folds/unfolds it, a session row opens the session. Typing hides the block and uses normal search, with goal descriptions added as search words for their sessions. |

## 2. What the user sees

### Ctrl+P with an empty box

- The **Sessions Tracker** block is on top, above Do. It replaces the normal Sessions group while the box is empty; Do,
  Workspaces, Go to and Settings stay below it.
- Each goal is a row with its short description (for example "Updating specs PR on vehicle planning"), its session
  count and one state mark (needs you, working, failed or done).
- Goals start expanded: subgroups show as quiet headings inside the goal, sessions as normal session rows under them.
  Enter or a click on a goal row folds or unfolds it; only a session row opens a session.
- Order: goals with a session needing the user first, then working, then most recent activity; goals whose shown
  sessions are all done sink to the bottom and carry the done mark.
- Only sessions with activity in the last 4 hours (plus still working/waiting) are listed. Archived sessions are gone
  immediately; a goal with no remaining shown session disappears.

### While typing

- The tracker block hides and Ctrl+P is the normal search over actions, sessions, workspaces, views and settings. All
  non-archived sessions are findable, old ones included.
- A goal's description is added as search words to each of its sessions, so typing "vehicle planning" finds them.

### Settings → Models

- A **Sessions Tracker** section beside Auto approval, with a Model row, an Effort row and an on/off switch.
- Model defaults to Auto (the backend's fastest good model), effort to low; the switch defaults to on.
- The section shows the backend the app is currently set to; each backend keeps its own saved choice, like Auto
  approval. A configured model the backend no longer offers or allows falls back to the fastest and shows the same
  warning as Auto approval.

### Tracker off or no result yet

- Switched off: no calls are made and Ctrl+P looks exactly as before (the flat Sessions group).
- On but before the first model answer: the block shows structural groups with plain labels (change name, Jira key,
  lead request, or the session's own title), so the block is never empty for long.

## 3. Tracked sessions and the activity window

**Tracked set:** the visible sessions — person-started or lead-launched sessions. Hidden runs (hooks, the auto-approval
classifier, the tracker's own hidden runs), side chats and sub-agents are never tracked, and archived sessions are
excluded. Sessions of every workspace and every backend are tracked together.

**In the 4-hour window:** a session is shown when
- it was created in the last 4 hours, or
- it received a message in the last 4 hours (from the user or another session), or
- a turn ended in the last 4 hours, or
- it is currently working or waiting on the user (a question, a secret request or an approval card).

The window is fixed, not a setting. Sessions outside it stay reachable by typing in normal search.

## 4. Anchors

Strong structural anchors are formed before the model is asked, so deterministic facts never depend on a model guess:

| Anchor | Key | Notes |
|---|---|---|
| OpenSpec change | workspace + change name | Includes the Change Master, its stage sessions and tasks tagged with the change. |
| Jira item / PR review group | review group (`groupId`), else Jira key of the review | Covers "Review all with AI" group sessions and individual PR reviews of the same Jira item. |
| Workspace Master request | the Workspace Master + the sessions it launched for its current ask | The lead's `launchedBy` sessions; a Change Master belongs to its change. |

A shared workspace or multi-repo workspace (ADR-0062) is only a hint passed to the model, never an anchor: two
unrelated sessions in the same repo are split into separate goals (or nested as subgroups) by the model.

Anchored sessions cannot be split across top-level goals by the model; it may place an anchor's sessions in one goal
and use subgroups inside it.

## 5. The model

### Setting and call

- Stored per backend in `Settings.sessionTracker`: `{ model, thinking, enabled }`, default `model: 'auto'`,
  `thinking: 'low'`, `enabled: true`. The Settings row edits the entry of the backend the app is set to; the tracker
  itself runs on the app's active backend only.
- Resolution matches the auto-approval classifier: use the configured model while the backend offers and allows it,
  otherwise fall back to the backend's fastest good model. No model available → no call; keep the last grouping or the
  structural fallback.
- On PI: one plain model completion with no tools, timeout about 15 s.
- On Copilot: a hidden temporary session (a `hookRun`-style hidden run the lists skip), read its last text and removed
  after the answer, timeout about 30 s.
- Cost: recorded in the per-backend daily ledger (ADR-0103) under the active backend, so it shows in today's spend.

### Input

One JSON/text bundle with the in-window sessions only, grouped by anchor. Per session:

- id, title, emoji
- workspace label, repo/multi-repo membership
- change and stage/subject (when on an OpenSpec change), Jira key / review group (when a review)
- lead role and launching session (when launched by a Workspace Master or Change Master)
- goal status, todo progress, session state (working, waiting for the user, failed, done)
- the one-line last result (`lastResult`), last activity time and creation time
- anchor id (when anchored) and the previous grouping this session had (goal and subgroup label)

Never included: conversation messages, user text, tool calls, outputs, files, or anything from untracked sessions.

### Output

The model returns goals:

```json
{
  "goals": [
    {
      "label": "Short sentence-case goal phrase",
      "subgroups": [{ "label": "Subgroup phrase", "sessionIds": ["…"] }],
      "sessionIds": ["…"]
    }
  ]
}
```

Rules given to the model: anchored sessions stay in one goal; leftover sessions are clustered by topic; a session
with nothing in common gets its own one-session goal; labels are short phrases (about 3–8 words, sentence case, at
most ~60 characters); keep the previous labels when the facts did not change; never invent session ids.

### Validation

The engine checks the answer before storing it:

- unknown session ids are dropped;
- anchored sessions assigned to different top-level goals are pulled back into one goal (the anchor's first goal);
- a session missing from the answer keeps its anchor goal, or gets its own one-session goal with a plain label;
- empty goals are dropped; labels are trimmed and cut to length;
- a goal's subgroups are kept only for sessions actually in that goal.

Malformed JSON or a missing answer is a failed refresh: the last good grouping stays.

## 6. Refresh and staleness

- **Triggers:** a tracked session created, renamed, messaged, finished a turn, archived/deleted or changed state. The
  trigger only sets a dirty flag and restarts a ~45 s timer (unref'ed). When the timer fires, one refresh runs; one
  call at a time, and changes during a call mark it dirty for the next one.
- **Stale:** the store is stale when it is dirty (a tracked session changed since the last result) or its result is
  older than ~15 min (so the 4-hour window and states stay current).
- **On opening Ctrl+P:** the UI shows the cached grouping immediately and asks the engine to refresh when the store is
  stale; the new result arrives through `session-tracker.changed` and updates the open palette.
- **Fail-soft:** a timeout, error, disabled tracker or missing model leaves the last good grouping in place. Before the
  first answer (or if there is none), the engine computes structural groups with plain labels from the anchors and
  single titles. No toast or dialog.

## 7. Storage, protocol and events

- Store file: `<dataDir>/session-tracker.json` with version, `updatedAt`, the model and backend that produced it, whether
  it is structural fallback, and the goals (`id`, `label`, `subgroups`, `sessionIds`).
- `Settings.sessionTracker?: Partial<Record<BackendId, BackendSessionTracker>>` with
  `BackendSessionTracker = { model?: string | null; thinking?: string | null; enabled?: boolean }`.
- `AppState.sessionTracker?: SessionTrackerState` carrying the stored grouping to every window.
- `EngineEvent` `{ type: 'session-tracker.changed', sessionId: '', … , tracker: SessionTrackerState }`.
- `POST /api/session-tracker/refresh` asks for a refresh if stale (or forces one), returning the current state; the UI
  calls it when Ctrl+P opens.

The UI never calls the model itself and never stores its own copy: the engine is the single source, so every window
and any later tool see the same map.

## 8. UI details

- **Block:** heading "Sessions Tracker" in the palette's group-heading style; a goal row and a session row are
  palette items (keyboard-reachable, the active row highlighted as today). Goal rows are selectable and fold/unfold on
  Enter or click; subgroup labels are non-selectable quiet headings like palette group headings; session rows use the
  existing session icon and open the session as today.
- **Goal row:** short description (cut with ellipsis on one line), session count, one state mark (needs you, working,
  failed or done). Goal descriptions are search words for their sessions while typing.
- **Ordering inside a goal:** sessions needing the user first, then working, then by recent activity; done sessions
  last.
- **States:** tracker off or no result → the palette is unchanged (flat Sessions group); tracker on with a structural
  fallback → the block renders those groups with plain labels.
- **Settings:** a section in Settings → Models next to Auto approval, built from the kit (Card, SearchSelect, Select,
  Switch, Chip), sentence case labels, tokens only. It shows the structure of the auto-approval section: Model,
  Effort, the fallback warning when the configured model is unavailable, and the switch to turn the tracker off.

## 9. Out of scope

- Manual corrections (rename a goal, move a session, merge goals) and user-managed goals.
- A chat with the tracker, a visible session, or an agent-facing MCP tool to read or change the tracker.
- Changes to the rail's grouping, leads or change groups.
- Configurable window, debounce, stale time and timeouts.
- Grouping archived sessions or history.
