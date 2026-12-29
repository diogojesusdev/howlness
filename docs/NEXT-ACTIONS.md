# Next-step actions and related sessions

Two things shown under an agent reply. Both are buttons; nothing runs until the user clicks.

## Proposed next steps

The block shows at every view level, focus included, like the related-sessions card below.

Before its final reply, the agent calls `suggest_next_steps` with up to 4 steps, each `{ label, hint?, action }`.
`{"steps":[]}` records that no follow-up is useful without showing an empty card. Both agent backends check for a real
tool call before completing the turn. If the agent skips it, the engine asks once before accepting that reply. A second omission
reports a failed turn rather than silently delivering an unchecked answer. Aborted turns and silent internal helpers
are exempt. Writing a tool call in the reply is not a call.

A label has to make sense on its own; `hint` is one plain sentence (140 characters at most) saying what the step does and where it runs. howlness decides
what an action can be: the registry in [`packages/protocol/src/next-actions.ts`](../packages/protocol/src/next-actions.ts).

| Kind | Params | One click does |
|---|---|---|
| `send_prompt` | prompt | sends the prompt to this session (generic escape hatch) |
| `start_session` | prompt, title?, model?, preset?, worktree? | new session in this workspace |
| `openspec_stage` | stage, change?, notes? | starts that OpenSpec stage (`startStage`); change defaults to the session's; `notes` scopes the run |
| `run_check` | check: verify, test, typecheck, build, lint | asks this session to run the check and report |
| `commit_and_push` | message? | asks this session to commit and push (never the default branch, never forced) |
| `open_pr` | title?, draft? | asks this session to open a PR |
| `open_session` | session_id | opens another session of the workspace |
| `send_message` | session_id, text | messages another session of the workspace |
| `openspec_apply`, `_update_change`, `_code_review`, `_code_quality`, `_review`, `_open_pr`, `_sonarqube` | change?, notes? | starts that OpenSpec stage in a new session (`startStage`; gates and clashes still apply); `notes` (max 2000) scopes the run, e.g. "only the uncommitted changes", and is prefilled in the stage draft (ADR-0086) |
| `openspec_next_stage` | change? | starts the stage the change panel recommends next |
| `openspec_open_change` | change? | opens the change in the OpenSpec panel |
| `openspec_relink_services` | change? | re-links the change's approved K8s env cluster settings (the same call the K8s env row's Link button makes); made by the deploy rule, not offered to the model |
| `openspec_stage` | stage, change?, notes? | any stage by name (sync, archive, E2E Validation, custom checks); `notes` as above |
| `open_url` | url (http/https) | opens the link |

How it stays safe:

- **Validated twice.** The engine (`normalizeNextSteps`, `apps/engine/src/next-steps.ts`) checks every step against the
  registry and tells the model what it dropped; the UI (`planStep`) checks again, so a stored item cannot exceed the registry.
- **No commands.** `run_check` takes a name, not a shell string. `commit_and_push`, `open_pr` and `run_check` resolve to
  a *prompt to the agent*, so its own tool approvals apply; the UI never runs git or a shell itself.
- **Scope.** `open_session` / `send_message` ids must exist in the session's workspace; `open_url` is http(s) only.
- **Regular sessions do the work.** A regular session is told (`SOLO_GUIDANCE`, `apps/engine/src/prompts.ts`, and a line in
  the `suggest_next_steps` description) to do the work itself, and the engine drops a `start_session` step (or the old
  `kind: "session"`) it proposes, saying why (`refuseNewSession` in `normalizeNextSteps`). Workspace Masters and change
  masters keep it; the registry is unchanged.
- **OpenSpec actions** are refused by the engine outside a folder that uses OpenSpec, and when neither the action nor the
  session names a change. `openspec_sonarqube` fails at click time with the runner's reason when the folder has not turned
  that check on. They only start stages; the stage prompts and gates are the OpenSpec feature's own.
- **Readable before clicking.** A row shows the bold label, the muted hint and where it runs (this session, a new session and
  its preset, a change, a link). Dismiss hides the block for that turn only.
- Steps in the older shape (`prompt` + `kind: here|session|open`) are accepted and converted to actions, and old timeline items still render; the tool schema advertises only the typed `action` shape. A rejected step comes back to the model with the exact path, accepted fields and any unexpected field names.
- **Pinned steps of an OpenSpec change.** For a session tagged with a change (a stage session or the Change Master), the
  engine puts up to `PINNED_STEPS_MAX` (2) steps that the change's state calls for in front of the model's own, drops the
  model's duplicates and stays within `MAX_NEXT_STEPS`; the model's grouped options are kept whole. The steps come from a
  pure rule table (`features/openspec/next-candidates.ts`) over what may be out of date (`invalidations.ts`: specs and
  tasks against the code, review.md against the specs, verify.md and the code checks against the code, unpushed work, CI,
  and deploys) and what just happened (code edited this turn, a stage finished, a push, a PR or CI change). A finished
  Apply turn counts as the specs matching the code its turn produced (a later drift is still stale). The rule follows
  the stage gates and the STOP BEFORE APPLY rule. When a repo is marked as deploying on push (the Code row's upload
  toggle, remembered per workspace for that repo target) and the change has K8s env cluster links set, pushed work newer
  than the last link gives a ranked step: **Re-link k8s services** once CI passes, or **Wait for CI, then re-link k8s
  services** while CI runs; a failing CI keeps the Fix CI step first. Nothing re-links on its own: the step is a button.
  When no recent repo report exists, pinning reads GitHub within a short timeout (2.5 s) and goes on without the repo
  facts if it has not answered. An empty list from the model stays empty. `openspec_status` shows the same facts and
  ranking ("What may be out of date", "Suggested next"), and
  `GET /api/scopes/:id/openspec/changes/:change/next-steps` serves them as data (`ChangeNextSteps` in
  `packages/protocol/src/change-state.ts`).

## Selecting and running

A click toggles a step into the selection; **Run selected (n)** executes it (`planSelection` in `nextSteps.ts`).
Steps that talk to this session (`run_check`, `commit_and_push`, `open_pr`, `send_prompt`) are merged into one numbered
prompt ("in order, stop at the first failure") and sent first, while this session is still open; every other step then
runs in order and starts its own session or navigates. A failing step is reported and the rest still run.

To add an action: add a spec to `NEXT_ACTION_SPECS`, a case to `parseNextAction` types (`NextAction`) and `resolveNextAction`;
the tool schema and description are generated from the registry. Add a new `NextEffect` (and its case in
`NextSteps.svelte`) only when no existing effect fits.

## Related sessions

`RelatedSessions.svelte` shows a card per session: title, state (running / needs you / failed / stopped / idle), how it
relates (started / messaged / linked / mentioned), backend and model, branch or OpenSpec change and stage, todo progress,
last activity and, once idle, the last result. A click opens the session. Sources (`apps/desktop/src/lib/related.ts`):

- the explicit `link_sessions` tool (a `links` timeline item);
- sessions this session started (`launchedBy`) or messaged (`messagedBy`) during the turn;
- sessions the replies mention (`howlness:session/<id>`, the older `howlness://session/<id>`, or a full session id).

The card belongs to the turn's **last reply**: it sits under it at every view level, so focus still shows how to reach
a session the answer talks about. A `links` item whose turn has no reply after it (still running, or it stopped before
answering) keeps its own row; otherwise that row is not drawn twice. Archived, temporary and sub-agent sessions are left
out. The Workspace Master's header list (`LaunchedSessions.svelte`) is unchanged.
