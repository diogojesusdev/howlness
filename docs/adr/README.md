# Architecture and decision records (ADRs)

One accepted decision per file, written when the decision is made and kept afterwards as the reason it was made.
An ADR is **immutable**: to change an Accepted decision, write a new ADR that supersedes it and mark the old one
`Superseded by ADR-NNNN`; never rewrite the old why or date.

`docs/adr/` is where the live, reversal-prone decisions live:

- **`docs/UX.md`** holds the binding rules for anything a user sees (checked and added to like code rules).
- **`docs/adr/`** (this folder) holds the decisions a future request could plausibly reverse: scope, architecture,
  providers, secrets, release, workflow. The index below is the short list to check before designing a change.
- **`docs/PLAN.md`** is the plan and the history: §1 (D1–D10) and §13 (the full decisions log with its dates and ids,
  `R…`, `E…`, `W…`, `N…`, `AH…`…) stay as written; the ADRs cite those entries instead of copying the log.
- **Topic docs** hold the designs behind the decisions: `ELECTRON-MIGRATION.md`, `COPILOT-BACKEND.md`,
  `DISTRIBUTION.md`, `AGENTIC-HOOKS.md`, `OPENSPEC-DESIGN.md`, `UX.md`.

## Index

### Workflow & landing

| ADR | Title | Status | Date |
|---|---|---|---|
| [0001](0001-landing-local-push-is-release.md) | Landing moves local `main` only; pushing is a release | Accepted | 2026-12-19 (recorded) |
| [0002](0002-never-touch-the-running-app.md) | Never touch the user's running app, its data folder or `~/.howlness` | Accepted | 2026-12-19 (recorded) |
| [0003](0003-one-session-one-worktree.md) | One session, one worktree; at most three local sessions; `land` is the only gate | Accepted | 2026-12-19 (recorded) |
| [0066](0066-landing-retries-failed-test-files-once.md) | A landing retries failed test files once, alone, and reports them as flaky | Accepted | 2026-12-28 |

### Architecture & shell

| ADR | Title | Status | Date |
|---|---|---|---|
| [0004](0004-electron-shell-and-page-boundary.md) | Electron shell, single window, engine on Electron's Node, page behind `window.howlness` | Accepted | 2026-12-09 |
| [0043](0043-shared-headless-engine.md) | Opt-in headless engine with shared sessions and device-local tools | Accepted | 2026-12-25 |
| [0044](0044-headless-follows-remote-main.md) | Headless installations follow remote main with a host-side updater | Accepted | 2026-12-25 |
| [0045](0045-desktop-shared-sessions.md) | Desktop shared sessions use the Pi and the current PC’s tools | Superseded by ADR-0046 | 2026-12-25 |
| [0046](0046-shared-sessions-in-workspace.md) | Connect shared servers in Settings and list their sessions in the Workspace | Accepted | 2026-12-25 |
| [0047](0047-headless-full-tools-and-client-approvals.md) | Headless sessions get the full server tool set, with approvals sent to the client | Accepted | 2026-12-25 |
| [0048](0048-shared-sessions-use-the-local-chat-ui.md) | Shared sessions run the local chat UI over a chat-scoped mirror of the engine API | Accepted | 2026-12-25 |
| [0050](0050-move-and-duplicate-shared-sessions.md) | Move a local session to the shared server, duplicate a shared one under No workspace, and keep the shared list self-refreshing | Accepted | 2026-12-26 |
| [0056](0056-attention-marks-on-the-app-icon.md) | The app icon shows what needs the user: a mark for sessions waiting, a count of unread results and a working indicator | Accepted | 2026-12-28 |

### Engine, providers & sessions

| ADR | Title | Status | Date |
|---|---|---|---|
| [0005](0005-pi-pinned-and-isolated.md) | PI runs in-process, pinned exactly and isolated in `apps/engine/src/pi` (lazy imports) | Accepted | 2026-12-08 (updated 2026-12-12) |
| [0006](0006-providers-pi-default-copilot-optional.md) | OpenRouter first, DeepSeek a second PI provider, Copilot CLI an optional ACP backend | Accepted (cost display superseded by ADR-0099) | 2026-12-08 (DeepSeek 2026-12-17) |
| [0099](0099-copilot-cost-in-dollars.md) | Show Copilot spending in dollars at one cent per credit | Accepted | 2026-12-30 |
| [0101](0101-today-spend-outside-session-records.md) | Keep today's spend outside session records | Superseded by ADR-0103 | 2026-12-30 |
| [0007](0007-no-read-only-review-scope.md) | No read-only reviewer scope: review sessions run like any other | Accepted | 2026-12-15 |
| [0008](0008-no-workspace-scratch-scope.md) | Sessions with no workspace run in an internal scratch scope shown as their own section | Accepted | 2026-12-13 |
| [0015](0015-orchestration-patterns.md) | Teach seven orchestration patterns from one catalog; agents choose and announce them, native executors come later | Accepted | 2026-12-19 |
| [0017](0017-orchestration-run-cards.md) | A native `run_approach` executor and live run cards for builder-verifier, council-of-models and specialist-reviewers | Accepted | 2026-12-19 |
| [0018](0018-worktree-orchestration-executors.md) | Worktree-backed `run_approach` executors (best-of-n, parallel-lanes) with apply-as-uncommitted and guard-kept worktrees | Accepted | 2026-12-19 |
| [0019](0019-verbatim-handoff-and-super-team-loop.md) | Verbatim hand-off lives in prompts and tool descriptions; the super-team loop is a composition over native executors | Accepted | 2026-12-19 |
| [0020](0020-change-master-never-archived.md) | A Change Master session is never archived | Superseded by ADR-0023 | 2026-12-21 |
| [0023](0023-leads-never-deleted-or-archived.md) | Leads are never deleted or archived; their history can be cleared in place | Superseded in part by ADR-0051 | 2026-12-21 |
| [0024](0024-archived-changes-keep-a-change-master.md) | Archived changes keep a Change Master, even an empty one | Accepted | 2026-12-21 |
| [0025](0025-merge-grill-into-normal.md) | Two session modes only; normal carries grill's adversarial instructions | Accepted (autopilot tool access superseded by ADR-0052) | 2026-12-21 |
| [0026](0026-plain-replies-collapsed-details.md) | Replies and questions are written in plain words, with technical details collapsed | Accepted | 2026-12-21 |
| [0070](0070-warm-voice-learned-quietly.md) | Replies sound warm, and agents learn the user's style quietly, with no notice in the chat | Accepted | 2026-12-28 |
| [0067](0067-session-log-in-chapters.md) | The session log is one view of plain-word chapters, built from the agent's own notes | Accepted | 2026-12-28 |
| [0068](0068-subagents-and-session-messages-in-the-log.md) | The log shows sub-agents and messages between sessions by their real names, where they happen | Accepted (superseded in part by ADR-0085) | 2026-12-28 |
| [0071](0071-no-run-commands-compact-in-the-context-popover.md) | Add no run commands to the composer; compact a session from the context meter | Accepted | 2026-12-28 |
| [0088](0088-smart-compact-fresh-context-when-big-and-idle.md) | Smart compact starts a fresh model context by itself (recap, no summary call) when a session is big and idle; a per-session switch in the context meter | Superseded by 0096 | 2026-12-29 |
| [0089](0089-persistent-skills-survive-compaction-word-for-word.md) | A persistent skill (pinned by the agent with `pin_skill`, or marked in Settings and then read) is re-injected word for word once after each compaction, rollover or fresh thread | Superseded by 0097 | 2026-12-29 |
| [0100](0100-copilot-cli-skills-can-be-persistent.md) | A skill the Copilot CLI lists from a file (plugin, personal) can be persistent and pinned; the CLI's built-in skills stay out | Accepted | 2026-12-30 |
| [0096](0096-smart-compact-resets-only-when-it-pays.md) | Smart compact resets a context by its growth and the real cache expiry, trims old tool output inside PI turns, and carries decisions and working notes over; no summary call | Accepted | 2026-12-29 |
| [0097](0097-skills-once-per-context-and-restored-after-it.md) | A skill is given once per model context; persistent and recently read skills come back word for word after a compaction or fresh context, also mid-turn | Accepted (CLI-only sentence superseded by ADR-0100) | 2026-12-29 |
| [0038](0038-persona-changes-mid-session.md) | A session's persona can change during the chat, from the next prompt | Accepted | 2026-12-22 |
| [0051](0051-clear-history-resets-session-cost-keeps-change-total.md) | Delete history resets a session's own cost; an OpenSpec change keeps its total | Superseded in part by ADR-0115 | 2026-12-26 |
| [0115](0115-record-every-model-call.md) | Record every model call in a ledger; workspace and app costs keep deleted sessions; only a cost review session reads it | Accepted | 2026-12-30 |
| [0052](0052-autopilot-has-no-ask-cards.md) | Autopilot has no ask-card tools and asks in its reply when truly blocked | Accepted | 2026-12-26 |
| [0092](0092-copilot-fusion.md) | Default to Copilot Fusion High and pool ACP servers by tier | Accepted | 2026-12-29 |
| [0093](0093-status-snapshots.md) | Chat status cards preserve the change report read for the reply | Accepted | 2026-12-29 |
| [0107](0107-status-card-actions-act-on-current-state.md) | A status card acts only on Latest, rechecks the target on each click, and reuses the app's flows (Fix CI is an editable draft that asks before pushing) | Accepted | 2026-12-30 |
| [0094](0094-copilot-interrupt.md) | Offer an explicit interrupt and continue action for Copilot | Accepted | 2026-12-29 |
| [0105](0105-agent-sessions-follow-active-backend-and-parent-permissions.md) | Agent-started sessions follow the active backend, sub-agents inherit their parent's permissions and default to Fusion on Copilot, and reviews switch backend in place | Accepted | 2026-12-30 |
| [0106](0106-change-master-task-in-sibling-repo.md) | A Change Master's task in a sibling repo keeps that repo's scope but is grouped under the Change Master's change | Accepted | 2026-12-30 |
| [0113](0113-change-master-small-work-sub-agent.md) | A Change Master's small in-folder work goes to a sub-agent, and OpenSpec stages always go to their stage sessions | Accepted | 2026-12-30 |
| [0053](0053-enter-steers-the-running-turn.md) | Enter sends a message into the running turn; Ctrl+Enter queues it for after | Accepted | 2026-12-27 |
| [0108](0108-no-cap-on-sessions-started-or-messaged.md) | No cap on how many sessions an agent starts or messages | Accepted |
| [0061](0061-copilot-large-mcp-servers-on-demand.md) | On the Copilot backend, MCP servers with more than 20 tools are reached on demand through a search-and-call gateway | Accepted | 2026-12-28 |
| [0114](0114-plugin-mcp-origin.md) | Installed Copilot plugin MCP servers are a first-class origin, switched and trusted in howlness and usable on every backend | Accepted | 2026-12-30 |
| [0062](0062-multi-repo-workspace.md) | A multi-repo workspace groups repos whose sessions know about and coordinate with each other | Accepted | 2026-12-28 |
| [0078](0078-pr-checks-are-the-latest-run-of-each-job.md) | A pull request's checks are the latest run of each job, not every row GitHub lists | Accepted | 2026-12-29 |
| [0079](0079-delegations-send-the-files-they-point-at.md) | A delegation sends the files it points at (`⟦att:N⟧`), only those, within the same workspace | Accepted | 2026-12-29 |
| [0080](0080-delegate-early-keep-the-user-talking.md) | Masters delegate early and keep answering; ordinary sessions hand off bounded subtasks, not the whole request | Accepted | 2026-12-29 |
| [0083](0083-plan-reminders-ride-on-tool-answers.md) | Plan reminders ride on tool answers as a one-line footer, `set_goal` takes the steps, `todo_tick` auto-advances, Copilot `sql` todos are mirrored; no extra silent turns | Accepted | 2026-12-29 |
| [0084](0084-masters-never-run-checks-themselves.md) | A Master never runs tests, E2E or checks itself: it has no file-write, background-command or browser tools, its shell refuses runners, and its buttons must delegate | Accepted | 2026-12-29 |
| [0085](0085-subagents-tab-and-copilot-task-over-mcp.md) | Sub-agents have their own side-panel tab, Copilot's run as howlness sub-agents, and a click in the log goes to the tab | Accepted (model inheritance superseded in part by ADR-0105) | 2026-12-29 |
| [0086](0086-openspec-sessions-use-prepared-checks.md) | OpenSpec sessions run prepared check stages (a scope goes in `notes`) and suggest the next check as a typed step | Accepted (the merged "Code Review" check superseded by ADR-0090) | 2026-12-29 |
| [0087](0087-change-master-tasks-are-normal-sessions-pinned-under-it.md) | A Change Master's non-stage tasks are normal emoji-and-title sessions, tagged with the change and pinned under it, never Runbook sessions | Accepted (cross-repo tagging and rail grouping superseded in part by ADR-0106; small in-folder work via sub-agent and start_session limits superseded in part by ADR-0113) | 2026-12-29 |
| [0090](0090-checks-run-in-parallel-with-one-report.md) | Code checks report only, run side by side as sub-agents of one Checks session (`run_checks`, also outside OpenSpec), add Code security, and hand one combined report to a persona session to fix | Accepted | 2026-12-29 |
| [0102](0102-checks-run-outlive-the-mcp-request.md) | `run_checks` returns a run id at once and its checks outlive the MCP request; `check_run_status` reads progress and the final report | Accepted | 2026-12-30 |
| [0058](0058-side-chat-for-a-session.md) | A session has one discardable, read-only side chat (a copy or blank) in the right-side panel, out of every list | Accepted | 2026-12-28 |

### Security & secrets

| ADR | Title | Status | Date |
|---|---|---|---|
| [0009](0009-secrets-never-in-the-repo.md) | Credentials are OS-encrypted or from the environment and never enter the repo | Accepted | 2026-12-09 |
| [0010](0010-web-search-hidden-browser-bridge.md) | Web search is a keyless chain through a hidden shell browser, never the user's profile | Accepted | 2026-12-13 |
| [0081](0081-mask-high-confidence-credentials-at-boundaries.md) | Only unmistakable credentials are masked, locally, at the boundaries howlness controls; discovered values are never stored | Accepted | 2026-12-29 |

### UI & UX

| ADR | Title | Status | Date |
|---|---|---|---|
| [0011](0011-missing-file-references-stay-plain.md) | A file reference that does not exist stays plain code or text | Accepted | 2026-12-19 |
| [0021](0021-top-bar-picks-change-and-branch.md) | The OpenSpec top bar picks the change and checks out its branch | Superseded by ADR-0082 | 2026-12-21 |
| [0064](0064-sessions-keep-the-branch-and-the-picked-change.md) | Starting a session never switches the user's branch, and a picked change is never forgotten | Accepted (superseded in part by ADR-0082) | 2026-12-28 |
| [0065](0065-review-all-prs-of-a-jira-item.md) | "Review all with AI" reviews every open PR of a Jira item against its acceptance criteria and shows what it cost | Accepted (cost display superseded by ADR-0099) | 2026-12-28 |
| [0022](0022-jira-key-pr-reviews.md) | Find and group PR reviews by Jira key through GitHub search | Accepted | 2026-12-21 |
| [0027](0027-pr-review-beside-the-diff.md) | A PR review is one screen: findings in the diff, its chat beside it, comments saved to GitHub as you go | Accepted | 2026-12-21 |
| [0028](0028-review-comment-marks-are-two.md) | A review comment is marked addressed or not addressed, nothing in between | Accepted (superseded in part by ADR-0104) | 2026-12-21 |
| [0104](0104-addressed-comments-stop-counting-as-open.md) | An addressed review comment is no longer open | Accepted | 2026-12-30 |
| [0060](0060-per-role-deep-review-settings.md) | A deep review can use its own agent, model, effort and context for each of its three sessions, or one setting for all | Accepted | 2026-12-28 |
| [0059](0059-pr-review-reading-order.md) | A PR review lists its files as a folder tree in reading order, and the diff follows that order | Accepted | 2026-12-28 |
| [0029](0029-one-kit-one-action-list.md) | Every control comes from the kit, every action from one list, and tests refuse the rest | Accepted | 2026-12-22 |
| [0030](0030-sentence-case-and-one-type-scale.md) | Names and controls are sentence case in the reading face, on one type scale | Accepted | 2026-12-22 |
| [0031](0031-one-settings-page-with-a-scope.md) | One Settings page; the scope at its top picks every workspace or this one | Accepted | 2026-12-22 |
| [0032](0032-openspec-overview-opens-on-the-summary.md) | OpenSpec Overview opens on a summary; the change graph is one click away | Superseded by ADR-0037 | 2026-12-22 |
| [0033](0033-top-bar-places-left-attention-right.md) | The top bar has places on the left and attention on the right; rare things wait in the ? menu | Superseded by ADR-0035 | 2026-12-22 |
| [0034](0034-all-changes-starts-steps-directly.md) | All changes starts next steps directly, one or several at once | Superseded by ADR-0098 | 2026-12-22 |
| [0074](0074-each-change-has-its-own-specs-checkout.md) | Each change has its own checkout of the specs repo, from Propose on | Accepted | 2026-12-29 |
| [0076](0076-agents-manage-the-code-repos-of-a-change.md) | Agents manage the code repos of a change, and Open PR asks for its permission first | Accepted | 2026-12-29 |
| [0035](0035-feedback-button-in-the-top-bar.md) | The top bar has places on the left and attention on the right; feedback has its own button | Superseded by ADR-0036 | 2026-12-22 |
| [0036](0036-feedback-for-everyone.md) | The top bar has places on the left and attention on the right; feedback has its own button | Accepted | 2026-12-22 |
| [0037](0037-openspec-overview-is-the-graph.md) | OpenSpec Overview is the change graph alone; its Summary is deprecated | Accepted (superseded in part by ADR-0077) | 2026-12-22 |
| [0109](0109-specs-lane-in-change-graph.md) | The change graph shows the OpenSpec store's pull request as a Specs lane, always on top | Accepted | 2026-12-28 |
| [0049](0049-side-panel-only-with-something-to-show.md) | The side panel appears only when it has something to show | Accepted (superseded in part by ADR-0077 and ADR-0098) | 2026-12-26 |
| [0115](0115-images-in-markdown.md) | Replies and markdown artifacts show screenshots, image artifacts and local image files; web images stay blocked | Accepted | 2026-12-30 |
| [0116](0116-reports-are-html-by-default.md) | Agents publish reports as HTML by default; plans, specs and short notes stay markdown | Accepted | 2026-12-30 |
| [0077](0077-openspec-workspaces-start-simple.md) | An OpenSpec workspace opens on one question, then on All changes, with one next step per change | Accepted (superseded in part by ADR-0082 and ADR-0098) | 2026-12-29 |
| [0082](0082-branch-picker-is-the-only-change-switch.md) | In an OpenSpec workspace the branch picker is the only way to switch the active change | Accepted (superseded in part by ADR-0098) | 2026-12-29 |
| [0098](0098-no-all-changes-tab.md) | The side panel has no All changes tab; an OpenSpec workspace opens on OpenSpec Overview | Accepted | 2026-12-29 |
| [0055](0055-copilot-quota-in-the-top-bar.md) | The Copilot plan's monthly usage shows in the top bar, as the share used | Superseded by ADR-0073 | 2026-12-28 |
| [0073](0073-copilot-quota-beside-the-backend.md) | The Copilot plan's usage is a short figure beside the backend indicator | Superseded by ADR-0103 | 2026-12-28 |
| [0103](0103-per-backend-today-spend-and-rate.md) | Today's spend, hourly rate and Copilot quota show for the active backend only, on a per-backend daily ledger | Accepted | 2026-12-30 |
| [0091](0091-quotes-in-one-strip-with-notes.md) | Every quote, from any surface, goes to one strip above the composer with its own optional note; a message can be quotes and notes only | Accepted | 2026-12-29 |
| [0110](0110-chat-follow-stops-only-on-click-or-significant-scroll.md) | Chat follow stops only on a click in the session or a significant upward scroll (96 px), not on layout shifts or nudges | Accepted | 2026-12-30 |
| [0112](0112-openspec-header-tabs-on-their-own-row.md) | An OpenSpec workspace header puts the view tabs on their own full-width row; the one-row breakpoint applies only to other workspaces | Accepted | 2026-12-30 |

### Distribution & release

| ADR | Title | Status | Date |
|---|---|---|---|
| [0012](0012-npm-launcher-and-editions.md) | npm launcher and payload, self-update with rollback, a Copilot-only edition | Accepted | 2026-12-09 (updated 2026-12-12) |
| [0016](0016-release-notes-and-version-display.md) | Release notes come from GitHub releases; source builds show the latest published version | Accepted | 2026-12-19 |
| [0039](0039-browser-smoke-set-gates-releases.md) | A small browser smoke set blocks releases; the full browser suite runs by hand | Accepted | 2026-12-22 |
| [0040](0040-mac-install-is-npx-no-signed-download.md) | Install on a Mac with npx; ship no signed download | Accepted | 2026-12-22 |
| [0041](0041-windows-commands-on-mac.md) | Off Windows, run .ps1 through pwsh and refuse other Windows-only commands with the reason | Accepted | 2026-12-22 |
| [0042](0042-mac-smoke-set-reports-only.md) | Run the browser smoke set on macOS on every push, reporting only | Accepted | 2026-12-22 |

| [0054](0054-background-commands-and-running-tab.md) | Agents run commands in the background, are woken when one ends, and the side panel's Running tab shows them with the sub-agents | Accepted (superseded in part by ADR-0085) | 2026-12-27 |
| [0057](0057-auto-approval-mode.md) | A fourth approval mode, Auto, lets a model on the session's backend decide risky tool calls; it is the default and fails closed to the card | Accepted (superseded in part by ADR-0069) | 2026-12-28 |
| [0069](0069-auto-approval-second-look.md) | Auto blocks only after a second look, skips plainly read-only commands, and lets the user's own words clear most rules | Accepted (the list of calls that skip the check extended by ADR-0095) | 2026-12-28 |
| [0072](0072-approvals-see-copilot-files-and-change-worktrees.md) | Approvals see every file a call names, patches included, and trust the worktrees made for a change | Accepted | 2026-12-28 |
| [0075](0075-agents-know-the-approval-rules-beforehand.md) | Agents are told the approval rules beforehand, and a card says what will happen | Accepted (superseded in part by ADR-0098) | 2026-12-29 |
| [0095](0095-auto-skips-project-checks-and-explains-blocks.md) | Auto runs the project's own checks unasked, does not judge an allowed call twice, and a block names its rule and a safer way | Accepted | 2026-12-29 |
| [0111](0111-sessions-tracker-in-ctrl-p.md) | A background Sessions Tracker groups active sessions across workspaces at the top of Ctrl P | Accepted | 2026-12-30 |
### Agentic hooks

| ADR | Title | Status | Date |
|---|---|---|---|
| [0013](0013-agentic-hooks.md) | Hooks are user-owned files, fail-open, with the shipped experimental ones off by default | Accepted | 2026-12-14 (updated 2026-12-15) |

### Product scope

| ADR | Title | Status | Date |
|---|---|---|---|
| [0014](0014-product-scope-without-jira-figma.md) | 1.0 covers every Workspace-tab capability except Jira and Figma, PR Reviews included | Accepted | 2026-12-08 |

## Add one

1. Copy [`TEMPLATE.md`](TEMPLATE.md) to `docs/adr/NNNN-kebab-title.md` with the next free number.
2. Keep it one screen: Context, Decision, Why / alternatives considered, Consequences. Cite the sources (PLAN entry
   ids, docs, commits) — do not invent a reason or a date the sources do not have; say "recorded" if the decision had
   no date of its own.
3. Status `Accepted`; add the row to the index above, in its area, **in the same commit**.
4. If an Accepted ADR is contradicted by the request or plan, do not implement it silently: tell the user which ADR,
   what it decided and why, and what would change — only the user can supersede it.
5. Superseding: write the new ADR (it says what it supersedes), change the old one's Status to
   `Superseded by ADR-NNNN`, and update both index rows.

ADRs are docs: a docs-only landing runs no checks and does not trigger a release.
