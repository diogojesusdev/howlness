# UX rules

How howlness screens should look and behave. The UI kit (`apps/desktop/src/lib/ui/README.md`) says *which* control to
use; this file says *where it goes and how it behaves*. Every rule here was learned from a fix that had to be made
after the fact (the commit log is full of them), so treat a rule as a known complaint you can avoid.

When you get a UI correction from the user that is not covered here, add it as a rule in the same change.

## 1. Fit in before standing out

- **The + on a workspace row offers what can start there.** On an OpenSpec workspace the rail row's `+` opens a menu
  with "New session" and "New change"; the change runs the same flow as the header's "New change…" (with a
  Jira site set, the dialog picks the PBI first; without one the workspace's Workspace Master opens with the prompt to
  edit), on whichever workspace the `+` belongs to. On any other workspace the `+` starts a new session directly. The
  button says it opens a menu (`aria-haspopup`, `aria-expanded`); Esc or a click elsewhere closes it.
- **Copy the nearest existing pattern.** Before designing anything, find the screen that already does something
  similar and match it: its row height, its header shape, its control placement. A new panel is a `TabDockPanel`
  tab in the `SideDock`, not a new column; a new popup is a `Menu` or `Popover`; a new list row looks like the rail's
  rows. A second way of doing the same job is a bug, even if it looks good on its own.
- **Same thing, same name, same icon, everywhere.** If Source control calls it the Code repo, so does OpenSpec. Reuse
  the semantic icon from `lib/icons.ts` for the same action across screens. What a button does comes from
  `lib/actions.ts` (`action="delete"`), which brings its icon: ↻ is again, ↶ is back to how it was, the bin deletes for good,
  ✕ only closes, clears or cancels, ✦ marks where AI writes. Look at `/kit.html` of your dev server before drawing a control.
- **A fact about a pull request is shown wherever that pull request is.** A merge conflict (or a failing check, or a
  change request) is not only in the panel the user happened to open: the OpenSpec column's PR line, the Related PRs
  row and the Source control column each say it, with the same word ("Conflicts"). The most blocking one leads the next
  action: a conflict outranks a failing check, which can only be judged again once the merge is clean.
- **Words:** names, titles and buttons are sentence case in the reading face; only the wordmark is in capitals. The code font is
  for code, paths, branches, commands, ids and aligned numbers. Sizes are the `--type-*` tokens, never px (ADR-0030).
- **Use the theme tokens** in `lib/theme/tokens.css` (`--text`, `--muted`, `--faint`, `--surface*`, `--border*`, `--radius*`,
  `--ok`/`--warn`/`--error`/`--info`, `--accent`). No raw hex colours, no new shades.
- **Ctrl P opens on what you are working on.** With the search box empty the palette's top block is the Sessions Tracker:
  each goal of the last four hours of activity (or still working or waiting on you), expanded, with its subgroups and
  sessions, in place of the Sessions group; Do, Workspaces, Go to and Settings stay below. Enter or click on a goal row
  folds it; only a session row opens a session. Typing hides the block and searches everything as before, with goal
  descriptions as extra search words for their sessions. With the tracker switched off or before its first grouping,
  the palette looks as it did before (ADR-0111).

## 2. Quiet at rest

The app is a place people watch agents work for hours. The resting state must be calm; only change, attention and
the thing being read get emphasis.

- **Tone separates regions, not lines.** The frame around the work (top bar, rail, side lists and panels, message box) is
  the darker `--frame`; the session is `--bg`; the session header with its plan is one flat `--surface-field` panel. No
  border, divider or shadow goes between two regions of different tone, and tones meet crisply: no blend or feathered
  edge. What rests (button, chip, badge, search box, card, choice) has a soft fill (`--fill`) and no outline; the edge
  comes back for keyboard focus. The lines that stay are `--hairline`, inside one region (under the workspace tabs,
  between workspaces or files), and edges that carry meaning: the gold mark of what is selected or waiting, a message's
  left bar, a floating menu or dialog, a text field or select, a stage's outline tag.
- **No boxes on chrome.** Header and row actions are `IconButton`s that are `quiet` or `bare`: no fill or outline until
  hover or focus. Tool calls in the chat have no outline or fill. The workspace header bar is borderless chrome too:
  its OpenSpec tag, branch picker, active-change label, Runbook/Stop and the run-state, question and
  sub-agent tags keep their colours and heights with no outline at rest; the pickers and buttons get a quiet hover
  fill, and keyboard focus brings the box (and focus ring) back. The right-hand side panel is the same quiet chrome:
  its maximize, panel-collapse and OpenSpec Overview header icon buttons and the artifact reader's action row are
  borderless at rest and show the box only on hover or keyboard focus.
- **On or off is a `Switch` at the right end of its row.** It says the state itself, so no "off" badge goes beside it. Picking several
  items to act on together is a checkbox; one of a few options is a `Segmented`.
- **One filled button per surface.** `primary` is the one thing this card, dialog or page head is for. Everything else is soft-filled, or
  quiet in headers and rows. In a dialog Cancel comes first and the main action last, at the bottom right.
- **Explain once, then step aside.** What a page is for is a `HowItWorks` note of two or three sentences the reader can close, not a
  permanent paragraph. The ? menu brings the notes back.
- **One emphasis at a time.** A row carries at most one coloured chip; header information (branch, cost, model) is a
  `quiet` `Chip`, plain muted text, not a badge.
- **Still means idle, motion means working.** Animate only something that is live (a running session's mark, a
  spinner on a running call). Idle indicators are static. Never stop an animation that means "working" to save CPU;
  slow it instead (see `lib/animations.ts`).
- **Only something that is working says "in progress".** A tooltip, aria-label or step panel says "in progress" only
  for a dot whose session or checks are working right now (OpenSpec Overview's Commit, Push, Apply, PR and Link halves
  do not: a branch with uncommitted files, unpushed commits, half-done tasks, an open pull request or a link it could
  not read says "not finished", "open" or "ready", and its badge and detail carry what is true without a session).
- **A link the graph cannot start says why before Start.** In OpenSpec Overview's Link confirm popover, a pair whose
  stage is off (K8s env for a cluster service, Local env for two local ones) shows the sentence naming the stage and
  `Settings → OpenSpec → Optional stages` and its Start stays disabled; it never starts and fails in a toast.
- **A link half whose env.json service is missing offers its runbook.** In OpenSpec Overview a Link half whose lane has
  no service of that environment in env.json says so in its hover hint ("No K8s service in env.json yet…"), still
  rings as a drop target on another lane of the same environment, and dropping between the two opens the link popover
  in place of Start with one sentence naming the lane dropped on (and the other lane when both are missing) and a
  primary `Draft K8s runbook` or `Draft Local runbook` button beside Cancel. The draft is the same session as the
  lane's runbook sparkle (or the existing K8s setup gate when the K8s env stage is off or the Kubernetes MCP is not
  installed and configured), never a dead drop or a new link form; when both lanes are missing it drafts the lane
  dropped on first. Enter drafts, Esc and a click away close the popover, and dropping anywhere else still cancels
  silently.
- **A plan is a chip until it is opened.** The session header shows the running step and `done/total`; the chip opens the
  plan strip under the header, and the choice holds across sessions until a reload.
- **A plan has one fold and one "show all".** The chip and the strip's title row fold it. Open, a plan of up
  to six steps shows them all; a longer one shows five around the running step and one button, `Show all N steps`, which
  lists the whole plan in place (scrolling only when it would not fit) and reads `Show fewer steps`. No counts of earlier
  or later steps.
- **Don't say it twice.** If the thread already shows something (a count, a status, a working line), the strip,
  header or badge does not repeat it. Drop the chip rather than add a second one.
- **A lead is named by its badge.** The Workspace Master's badge is its role alone; a Change Master's badge carries the
  change it drives as a second line under the role, in the same small block — never as a separate title beside it.
- **A lead's name is not the user's to edit.** Neither the Workspace Master nor a Change Master offers a rename: no
  pencil beside the badge, no double-click on it, no Rename… in the header's ⋯ menu, and no "Double-click to rename"
  hint on its rail card. A Change Master is named after the feature it drives by its own agent; an ordinary session
  keeps its pencil and double-click rename.
- **A lead's session blocks return to that lead.** Opening a session from a session block on a Workspace Master or
  Change Master view (a related-session row, the launched strip, or a launched row under the lead's rail card) lands in
  that session with the same `Back to Workspace Master` / `Back to Change Master` button above the composer that opening
  it from the rail shows. A card click from a lead never replaces that button with the quiet `Go back to …` header
  breadcrumb (kept for card clicks from ordinary sessions), so the labelled lead return stays visible at every width.
- **A stage tag names the kind, a short subject names which one.** Where a stage runs more than once per change for
  different things (a Runbook per env and repo), the rail and the chat header show that subject in quiet text after
  the tag; the stages that run once per change keep the tag alone.
- **A control already says it.** A Start / Stop button makes a "running" or "stopped" label beside it redundant: write
  only the states the control does not (starting, not healthy, unknown). A segmented choice (Local env / K8s env) is
  a filled track with the chosen side marked, never two loose words.
  A link between two services is one button whose word is its state ("Linked" green / "Link"), a line from the
  service it starts from (green on, amber when the target is down, dashed off) and a dimmed target name; "stopped",
  "linked" and "detected" are not written beside it. Only what is wrong gets a mark (a red ? for a link env.json
  does not declare).
- **Attention is loud, the rest is not.** Unread sessions, a question waiting for the user, a failed hook and a denied
  permission must stand out clearly (red or accent). Everything else stays muted.
- **A refused tool call is told once, in plain words.** The log shows one row in the chapter column ("Auto approval blocked
  a tool call", then `read env.json — why`), the toast is the same two lines plus the session it came from, and neither
  carries full paths, backticks or the CLI's own wording (that is one click away under Details). One refused turn is one
  toast, never a warning and then an error. howlness's own "take another way" follow-up is labelled `howlness`; only a
  real agentic hook is labelled `Agentic hook`. A hook row is one quiet line (a denied one opens itself, so its way to
  switch it off stays in view) and opens into a sunken panel.
- **A toast that comes from a session has an `Open session` button** unless that session is already the one in front.
  A toast with an error or a button stays 16 s and waits while the pointer or focus is on it (then 5 s more); a plain
  one stays 4.5 s.
- **A folded rail section shows the most urgent session inside.** A folded workspace row, Other group, PR reviews group
  or No workspace head carries one `StateMark` for what its sessions add up to: needs (a question, or the permission
  shield when one asks for a tool permission), then failed (an error or an interrupted turn), then running; nothing when
  every session is idle or finished, and archived history carries no mark. Open, it carries none: the mark is on the
  session's own row, at its right end before the age, so one piece of news is drawn once. A narrow rail that hides the
  row's marks keeps the same news in its tooltip and accessible name.
- **The session in front of the user is never new.** A turn that ends in the open session while the window is looked at
  (it is in front, or the user has just clicked or typed in it) is read as it ends, with no NEW tag, unread accent or
  unread count on its row, card or workspace. A turn that ends while the window is hidden or in another app stays
  unread only until the user comes back or clicks into the window, and is then read without another focus change.
- **One row, one control height.** Controls sharing a row are the same height: a status chip pairs with a `size="sm"`
  button, never an ordinary 30px one, and a count badge uses the same small height as a chip. A CLI or service that is
  found is shown in green with a check icon (`ok`); missing is the warning tone with an alert icon (`warn`). The
  question wizard's Back, Next, Let the agent decide and Dismiss and stop buttons all use that one height.
- **Reply generation time is quiet at rest, on the reply's own last line.** How long the model took to write a reply is
  faint mono inline at the end of its last paragraph (or its last block's header), visible without hover and never on a
  new row over the text; older replies with no recorded time show nothing.
- **Durations read in hours, minutes and seconds.** A live timer or recorded duration over a minute is written as
  `4m 54s` or `1h 2m 5s`, never as raw total seconds like `294s`; below a minute keep the short `9.3s` / `12s` form.
- **A web link in an agent reply reads as a link and shows where it goes on hover.** In the chat's agent output (live or
  finished replies, notices and reasoning) an external `http(s)` or `mailto` markdown link carries a small `↗` after its
  text at rest, and hovering or focusing it shows the full target in the app tooltip (`data-tip`). Internal howlness
  links, URL code spans, the user's own prompt and every other markdown surface (Notes, artifacts, PR comments, release
  notes) keep their current look.

## 3. Compact, one line, use the width

- **Two rows above the chat.** The workspace header holds the name, branch, views, run control and folder actions on one
  row, and drops the views to a second row only when the pane is too narrow. The one exception is an OpenSpec workspace,
  where the views always get their own full-width row under the name, `openspec` tag, branch picker, active change and
  folder actions, with their full labels (ADR-0112). The session header holds the title, the plan
  chip and the cost. A session's branch shows there only when it differs from the workspace's or has a pull request.
- **Session actions show on hover or keyboard focus** (rename, find, copy link, clear, side chat); their room is kept so
  nothing shifts, and they stay visible on touch screens. The ⋯ menu always shows.
- **One + in the rail head adds things:** a session with no workspace, a workspace, a multi-repo one, an import. A
  workspace row's + keeps its place; its ⋯ appears to the left of it.
- **Prefer one line.** Headers, rows and control groups go on a single line: the session header, the top bar (one
  small control tall), Capabilities rows, the composer's controls. Two stacked rows need a reason.
- **The Change graph fits when it can, and scrolls when it cannot.** In OpenSpec Overview the drawing uses the panel
  width down to its smallest columns and otherwise scrolls sideways; its own viewport never grows taller than the side
  panel's visible body, so at any window size or zoom the drawing scrolls inside itself in both directions with its
  scrollbars in reach, while the panel scrolls the rest of the column — no lane, step, branch line, Link route or
  detail is cut off unreachable. A repo lane's branch line leaves the trunk at Review and ends at its Merge step; only
  a related pull request still rises into Sync.
- **The pinned question fits the pane at any zoom.** A waiting question above the composer never extends past the chat pane: when the pane is shorter than the card needs (high zoom, a short window), the composer area takes what is left under the session header, the card keeps readable minimums on its scrolling explanation and choices, and the card itself scrolls so the question, choices, answer box and actions all stay reachable. It never clips its bottom controls off the window.
- **A placeholder belongs inside its box.** A hint that wraps in a narrow box takes the height it needs and grows the box, so the controls below never have its text painted over them; where the box has no room for a second line (the PR review chat), the hint is cut to one line instead.
- **The composer's buttons share its picker row, and its readouts start at the top edge.** The
  context meter sits to the right of the editor on its line, with only the composer's padding above them; below them
  the prompt settings button starts on the left and the attach/secrets buttons and Stop/Queue (or Send) end the same
  line on the right. No band is left between the meter and the top of the message box. In a narrow composer the meta moves back
  above the buttons and the editor takes the full width before anything is clipped or wrapped.
- **Compacting a session lives in the context meter's popover** (ADR-0071), next to the numbers it changes. While it runs the
  meter itself says "Compacting…", so nothing in the composer moves; afterwards the thread gets a "context compacted" line and
  keeps every message. When it cannot run, the popover says why under the button; only a real failure is red.
- **Enter reaches the agent now, Ctrl+Enter waits for the end of the turn.** While a turn runs, a sent message joins it
  at the next step without stopping it (ADR-0053). It stays in the panel above the composer, where it can be edited or
  removed, until the agent has read it; only then is it a row of the thread. Shift+Enter is always a new line. A backend
  that cannot take a message mid-turn (Copilot) queues on Enter, and its button says Queue.
- **What runs beside the chat is followed beside the chat.** The side panel's Running tab lists the open session's
  background commands (ADR-0054) and its Sub-agents tab lists its sub-agents (ADR-0085): running ones first, then the ended
  ones, newest first. A row is a name, how long it took and its latest line; only trouble gets a word ("failed · exit 1",
  "needs you"). Clicking one opens its live output or its conversation in the panel, with a Stop for a working sub-agent,
  a box to write to it and its question or approval to answer, and the main chat stays open. Each tab is there only when
  the session has something for it, and it never brings itself to the front (a click on a sub-agent line in the log is
  the user asking for it).
- **The composer says what the next prompt will get.** One button reads `persona · model · effort · context · mode · skills ·
  permissions` and opens one panel with every setting and its value, in that same order. The Default persona, normal mode and
  automatic skills say nothing; picked skills are a count (`2 skills`), with their names in the tooltip and the panel. In a
  narrow composer the text takes a second line beside the stacked readout. A new prompt setting is a row in the panel, not
  another button, and there are no presets that set several at once.
- **Every prompt setting can change during a chat,** the persona too (ADR-0038). What cannot reach the running turn waits for
  the next prompt and is marked as waiting.
- **The session history keeps a readable measure on a wide pane.** In the session view only — replies, thinking, the
  user's own prompt bubbles, the question block (in the thread, or pinned above the composer), Next steps and Related
  sessions — content is capped at
  about 76 characters (`--prose-measure`) and centred in the pane. Other markdown surfaces (Notes, OpenSpec files,
  artifacts, hover cards, PR comments, the markdown inside a question card) stay full-width and left-aligned. A message
  row spans the measure column, so the user's prompt bubble sits at its right edge and a notification from another
  session, a Workspace Master or the app at its left edge — a short message is never centred in the column. Wide
  elements may use the full pane width, bleeding out on both sides: code blocks and the `howl-*`
  rich blocks stay full-width panels, except `howl-details` (the technical details), which is text to read and keeps the
  measure, with anything wider scrolling inside it, while a content-width one (a table, a diagram, an image alone in its paragraph)
  is centred in the pane like the prose, and one wider than the pane still takes the full width — a wide table scrolls
  inside its own box from its left edge rather than stretching the text or sitting flush left. A reply's hover actions
  (quote, details) sit at the measure's right edge, not the far right of the pane. In a pane narrower than the measure
  nothing changes. An opened message between sessions opens a little wider than the measure (`--talk-open-measure`, the
  output column plus a fixed amount), centred in the pane and clamped to it when the pane is narrower; its closed row
  stays in the measure column.
- **Text gets the room; controls take their size.** A title or name gets the whole row until hover reveals actions.
  Long names are cut with an ellipsis, paths in the middle, never wrapped into a second line of chrome. Show the full
  value in a tooltip or hover card.
- **The top bar is the window's title bar.** The desktop window hides its OS title bar, so the app's own top bar is the
  top of the window: dragging its background moves the window, and the OS-drawn minimize/maximize/close buttons sit over
  its right end (Window Controls Overlay; macOS keeps its native traffic lights). The bar stays one control height
  (`--titlebar-h`), reserves the caption buttons' corner from `titlebar-area-*` so no control sits under them, and every
  tab, button, chip and link in it remains clickable (controls opt out of the drag region, the bar's background does
  not).
- **The top bar's figures describe the active backend only.** Under the app name, today's spend (`$X today`) and its
  average hourly rate (`$Y/hour`, over the day elapsed so far with one hour as the shortest window) follow the active
  backend and give way to the word "Cost" when it has spent nothing today; in a narrow bar the rate goes before the cost. The Copilot plan's
  `(N% used)` shows only while Copilot is the active backend. The exact figures are in the tooltips (ADR-0103).
- **Adapt to narrow, don't break.** Every surface must work in a narrow pane: hide optional values (
  counts) before anything wraps or clips. Popovers and menus stay inside the window.
- **Snug.** Cards size to their content; no empty gaps, no padding added to "balance" a layout. Only the part that can
  be long (an explanation, a diff) scrolls, never the whole card with its buttons.

- **A workspace never opens on an endless spinner.** Opening a workspace (the app starting on the last one) opens the session the user last had open there; when that one is gone, the most relevant session on offer instead of nothing: one waiting on the user, else the workspace's Workspace Master, else the most recently updated session the user can call their own, and only when nothing else is left a session a Workspace Master launched (`restoreSession.ts`). A workspace with no session at all shows the empty-pane card ("No session yet", with where `+ New session` is) — the rail and header carry the way to start one, so the pane adds no button.
- **An OpenSpec workspace opens on OpenSpec Overview, the change graph** (ADR-0098, ADR-0037). There is no list of all open
  changes: people work on one change at a time. A tab the user explicitly picked stays selected for that workspace.
- **An empty OpenSpec workspace asks one question.** No change and no session that ran: the Workspace Master's chat shows "What do
  you want to change?" over its composer, and the side panel, active-change label and other views wait (the views in More) until there is
  work (`openspec/firstStart.ts`).
- **A change says one line and offers one button.** OpenSpec Overview shows where the change stands in one sentence and the one
  thing to do now; everything else is in "Other steps", with "Why these steps?". The order never differs between places: waiting
  for the user, running, conflict, review comments, failing checks, next stage. Until GitHub answered, it says so and offers nothing.
- **Rows never move by themselves.** Changes and sessions keep the order they were made in; attention is a mark on the row.
- **A question is not repeated on the session that shows it.** While its session is open, the rail, the panel and the step do not
  mark it again; everywhere else they do.
- **Old content stays while new content loads.** Say "Updating…" beside it; never blank it. Repeated reads go through `keepFresh`
  and the slow-read queue (`lib/slowReads.ts`), so a click always finds a free connection.
- **Say the real reason.** When GitHub gives a message ("the account is locked due to a billing issue"), show that message. Checks
  that never started are "did not start", never "failing", and no agent is offered to fix them.
- **A stage name carries one plain sentence** wherever it can be started (`openspec/stageLines.ts`). A new built-in stage needs one.
- **Optional tools do not warn.** A missing Jira address is marked only for a workspace that uses Jira.
- **After the user's own Stop, Continue is the last thing in the chat** until they write something else.
- **What waits for you in another change shows in the rail and in the top bar's Needs you** (ADR-0098). A question from
  another change never opens the side panel or switches its tab.
- **In an OpenSpec workspace the branch picker is the only way to switch the active change** (ADR-0082, which supersedes
  ADR-0021). The header reads name, `openspec` tag, branch picker, then a quiet, non-interactive label with the
  active change's title (bold, cut with an ellipsis before it crowds the tabs, step in faint text, name and step in
  the tooltip). It has no chevron, fill or outline, so it never reads as a second picker. A branch row in the picker
  names the change it holds (right-aligned, faint) when that is already known: the folder branch's changes and the
  branches of changes with their own checkout, never a read of every branch. Picking a branch checks it out (or, for a
  change that has its own checkout, pivots the views to it without touching the folder's branch), then the label and
  every OpenSpec view show the one open change on that branch. While the pick runs they show "Updating…", and a
  refused or failed checkout leaves the previous branch, label and views as they were. A branch with no open change
  reads "No open change on <branch>" with `New change…` beside it; a branch with several says "N open changes on
  <branch>" and shows none of them. `New change…` lives in the rail's `+` menu and in the "no open change" state, not
  in the top bar. Opening a session never switches the branch (ADR-0064); it only shows the change that session works on.
- **Archived changes are not offered in the UI.** No picker, list or fallback shows an archived change as the active
  one; after the last open change of a branch is archived the views say "No open change". The engine, the CLI and
  sessions still read and archive them.
- **A drawn progress shows every step, done or not.** In a graph or timeline (OpenSpec Overview), each step is a dot
  with its label beside it, on its own line: a step that has not happened yet is a hollow dot, never left out, and
  parallel lines (one per code repo) have the same steps in the same columns so they can be compared at a glance.
- **A step's trouble is visible before hover or click.** In OpenSpec Overview, missing, stale, failed or blocked work
  puts one compact mark above the step's dot — above its label on the trunk, where the label sits over the dot: code
  checks summarize the checks that need attention in Checks' own glyphs (○ not run, ↻ out of date, ✗ failed), and a
  pull request marks a conflict, a change request, being behind its base (N behind), open comments, a draft or its
  approvals. The hover text names every check or blocker and picking the step opens its panel; the badge shares the
  step's hit area and is not a second control.
- **A repo lane is one visual group.** In OpenSpec Overview, its Code row, controls, branch and every step share one
  subtly hue-tinted band; the shared trunk steps stay outside, so it is clear at rest what belongs to that repo.
- **A repo's name is never truncated in its Code card, and Create worktree sits on the missing card.** In the Code
  section (the graph's lane heads and the focused repo detail alike), the repo name always reads in full whatever its
  state: the head wraps its state chip, actions and Create worktree button onto the next line rather than squeezing the
  name to an ellipsis. A repo whose worktree is missing (`no worktree yet`) carries its own quiet, borderless
  `Create worktree` button on its card (no shared "Prepare N repos" button under the graph or in the focus view), its
  label split across two lines (one word per line); its hover lists exactly what creating the worktree will do for
  that repo, one action per line (clone when the app's clone is missing, fetch origin, create the worktree, check out
  the branch, naming the existing local branch, origin tracking or new branch it uses).
- **Green means complete.** In OpenSpec Overview a finished step is a green dot (`--ok`), on the trunk and inside every
  repo lane alike; a lane's hue only identifies the lane (its band, its name, its branch line) and never says "done".
  The other states keep their own colours (current accent, stale and needs amber, failed error, not yet a hollow dot),
  and a picked finished dot stays green under its primary ring.
- **A stage's tag carries its own colour.** Every stage has one hue from the stage tokens (`--stage-*` in
  `lib/theme/tokens.css`), so the same stage reads the same on the rail's session rows, the Change Master's launched
  rows and the Checks strip. Only the official OpenSpec stages (Propose, Review, Apply, Update change, Sync, Archive:
  the ones the OpenSpec CLI runs, listed in `OPENSPEC_STAGES` in `lib/openspec/stageStyle.ts`) have a filled tag — a
  solid muted fill of their hue with the text and icon in its ink and a matching border. Every other stage (the built-in
  checks, environments, Runbook, Summary, PR triage and custom stages) is an outline tag with no fill in its own hue; a
  custom or unknown stage takes the neutral stage colour. Inside the Workspaces rail the stage is never a chip box: its icon and its
  caps name are in the full stage ink, and an official OpenSpec stage's name is the bolder one. A Change Master's
  launched rows read the same.
- **A change's card leads with its Change Master.** In the Workspaces rail an OpenSpec change is one compact card, the one
  filled surface of its workspace and without an outline, whose Change Master band is the whole change header. Its top
  line carries the round ◎ badge with its state mark and "Change Master" — no subtitle or state line (the empty hint,
  current activity or last reply, last active time and what the role does live in the card's tooltip and accessible
  name); the second line, on the role's text edge, carries the change name (sprint id), the archived pill and task
  progress, with the Jira link and + new session buttons at the right. There is no chevron, filled Open button or
  separate change head row: clicking anywhere on the card opens the Change Master session, expands that change's sessions
  and picks the change in the OpenSpec panel; only the Jira link, the + new session button and the ⋯ menu keep their own
  click. The card has one keyboard-focusable main control that opens it (Enter/Space), with those three as their own
  focusable controls. Under the band come the Propose · Apply · Sync · Archive stage ribbon (done filled, the current
  stage amber and the only coloured label, the rest grey) and its sessions. The Workspace Master is the same row in
  purple with no surface of its own. Other (and a workspace without OpenSpec) keeps its plain collapsible row with the
  chevron; what Other means is in its tooltip.
- **A rail session is one line.** What it is (its stage's icon, or its own emoji) in the leading slot, then its name, or
  its stage and subject, then its state mark and age at the right. No box, fill or coloured edge at rest. A Runbook of
  the Local Env names only its repo (`RUNBOOK frontend`), any other environment is written out, and the tooltip keeps
  the whole subject. Every leading slot of a workspace (folder icon, Master's badge, stage icon, emoji) shares one
  column, and so do the names. The hover checkbox takes the slot, so the name never moves.
- **A thread ties sessions to their Master.** A 1px line in the Master's hue (purple for the Workspace Master, teal for a
  Change Master) runs from its badge to each session of its own: a session with an icon is a bead on it, one without
  hangs from it on a short elbow, and it ends at the last session, before Archived. It is faint at rest and full while
  the workspace or the change card is pointed at. No thread means no Master launched it, so Other has none.
- **A Master's block holds only its own workspace's sessions.** A session another workspace's Master started or messaged
  stays in its own workspace's block: the Masters of two workspaces can message each other, but the rail never draws that
  link — no row under the Master's card, no thread, no count, no "waiting for" line.
- **A Change Master's task in a sibling repo shows under the change.** In a multi-repo workspace a task the Change Master
  starts in another repo (`start_session` with `repo`) keeps that repo's scope, worktree, git rules and workspace totals,
  but the rail lists it in the Change Master's change group, pinned with its other non-stage tasks, and not as a loose
  row of the sibling workspace's list. Clicking it opens it in its own repo's workspace; sub-agents and older untagged
  tasks of that Change Master follow the same rule. A task outside the multi-repo workspace never attaches.
- **A cost is a way in.** The session's cost opens its breakdown beside the chat, the workspace's its Cost view and today's cost the
  Cost page. What each cost was paid for keeps one set of colours and names everywhere (`lib/costs/parts.ts`), and the split is called an estimate.
- **One quiet hint at most.** A cost hint is one line above the message box, only about something the user controls, with the button that
  does it. It can be closed for good and turned off in Settings (ADR-0115).
- **Figures and rare actions wait for the pointer.** A workspace's and a Master's cost, the ⋯ menu, rename and the
  Archived trash show on hover or keyboard focus; the + stays. The `openspec` tag gives way to its icon then, and in a
  narrow rail.
- **Each workspace is one block, set apart by a hairline.** On the Workspaces rail a workspace's row, its Workspace Master
  and its session list (change cards, Other, PR reviews, Archived) follow each other with no tint or box; a hairline
  separates it from the next workspace, and No workspace has a dashed one. It survives collapsing, searching and the
  narrow rail.
- **A service link is made by dragging from one Link half to another lane's half of the same environment.** In OpenSpec
  Overview, hovering a pill half shows the hint "Drag onto another lane's Local to link" (or its K8s twin) and lights up
  the other lanes' same-environment halves with the primary ring while the other halves dim; the rings clear when the
  pointer leaves. Dragging from the source half past a few pixels draws the dashed preview line from that half following
  the pointer, and releasing on another lane's same-environment half opens one small popover at the source half:
  `shortName(from) → shortName(to)`, Start / Cancel when both lanes have a service, else the draft-runbook popover
  above. Releasing anywhere else cancels with no popover. Enter starts (or drafts), Esc and a click away close the
  popover. A press that does not move is just a click: it selects the half like any other step. While the link session
  runs, the preview line and the source half keep the working look until the real link line appears. Linking is
  drag-and-drop only: there are no "Link to…" chips in the half's detail, no click-a-target path, and deliberately no
  keyboard path. There is no link form anywhere else.
- **The reasons behind the steps unfold in place.** "Why these steps?" in "Other steps" opens them under the button, not in a
  floating panel over the graph.
- **Both environments of a repo sit in its lane box, not behind a switch.** OpenSpec Overview shows a repo's Local env
  and K8s env rows at once (service dots and names, a runbook per environment); no environment switch hides one there.
  Starting or stopping a service asks in a small popover that names the service and shows the env.json command it runs:
  the popover is the confirmation. There is no env-wide switch or Start all, and adding a
  repo or folder sits under the graph, not in its Code header.
- **A control that needs something not set up yet stays out.** A service's Start, Stop and Reload wait for its
  environment's runbook (it is what defines the services) and for any draft of that runbook in flight: until then the
  row shows the sparkle (or its spinner) to draft it, never a button that could not work — you cannot start a service
  the runbook has not defined.
- **An action that runs once for the whole change says so, inside its button.** A stage that acts on every code repo
  (Apply, Update change, the code checks, Sync…) carries "all repos" as a second line inside its own button, smaller and
  muted under the label — in a lane's detail and on the Next buttons — with the explanation in that line's tooltip. It
  is part of the button, never a tag floating beside it. A repo's own step (Commit, Push, PR, CI, Link, Merge) carries
  no note: it is that repo's alone.
- **Buttons beside each other are one height and one type size.** Controls in a row — an action row, a Next row, a Checks
  row, a confirmation — share the md control height (`--ctl-md`, 30px) and one font size, whatever their variant
  (primary, danger, quiet), label length or second line: a `note` ("all repos") sits inside that height and never grows
  its button past a one-line neighbour (`controls.css`: a note-bearing `Button` is the md height, never `auto`). Build
  the row from the kit's `Button`; a row that needs the primary Next look matches that height and type size instead of
  hand-rolling its own padding and line-height.
- **The OpenSpec store's pull request is a Specs lane, always the top lane of the graph (ADR-0109).** Steps Commit, Push,
  PR, CI, Merge; no Link pill and no Local or K8s rows. It is drawn apart from code lanes: a dashed band with a solid left
  edge, a tinted background and the trunk's hue, and a head "Specs · repo · branch". When the store is itself a target
  repo no second lane is drawn. The header has no GitHub icon for the store's PR any more; the lane's PR step is the way in.
- **A graph step's detail opens inside its own lane.** One detail per repo lane, under that lane's steps and bounded by
  its band (the lane grows, the lanes below move down with it); picking another step on the same repo replaces it,
  picking the same step again or the ✕ in its header closes it. A second repo's detail opens beside the first. The
  change's own steps (Propose, Review, Sync, Archive) put their detail under the trunk's line, above the first lane,
  pushing the lanes down; only a related pull request still uses the panel under the drawing.
- **An archived change keeps the graph's detail panels, read-only.** Picking + Related PR, a related pull request, a
  lane, a repo or a step on an archived change opens the same panel as on an active change (the Related PRs panel
  under the drawing, a lane's detail inside its band, the trunk's under its line). Writes are refused on an archived
  change, so the Related PRs panel lists its tracked pull requests with a quiet read-only note and no add or remove
  controls, and stage actions stay out.
- **A graph step's detail is one flat surface.** The detail container (the lane band for a lane's detail, the trunk's box for its own) is the only background and the only left border: both use the app background (`--bg`) with a single 2px left border in the lane's hue (primary on the trunk), and the step head and every block inside it (the `ws-rail-step` head row, the repo box, banners) keep their text and controls but draw no background or left border of their own.
- **A graph node's detail adds what the node does not.** Its panel hangs under the row it belongs to, so it never draws
  that row again: the repo's name and its buttons are on the lane box above, and the detail holds only what the box
  leaves out (the uncommitted files of Commit, the links of Link, the comments line of PR). Same rule as "don't say it
  twice": repeating the row costs height and reads as a second, separate repo.
- **A graph step's detail opens with its step, not the repo or state the graph already shows.** The panel head names only
  the picked step (Propose, Apply, Commit, Local link, Repo, Related PRs…) beside its close control (its section's
  aria-label still names the repo for assistive technology); the repo name, lane state words and dot glyphs stay on the
  graph above. Its prose is shown only when it adds a fact the dot, badge, buttons or env/link/PR rows do not — files
  written, a review verdict, why specs are stale, which PRs block Sync, failing check names, what a link writes, or a
  repo that could not be read — never a restated count, state, action or wait already beside a button; a review gate
  and Apply-anyway state are written once, by their control. Every action button, waiting reason, Checks strip,
  uncommitted-files list, Clarify question control, env/link row, PR line and Related PRs content stays; a section
  heading already in the panel head is not drawn a second time in the body.
- **A repo's Link step is one pill of two halves, Local | K8s, and its detail names each thing once.** In OpenSpec
  Overview the Link column shows one segmented pill per lane with Local on the left and K8s on the right, the label
  inside each half: linked fills green (`--ok` with dark text), not linked the muted fill, and unknown/unreadable amber
  (`--warn`); a lane with no link of that environment still shows its half in the not-linked fill. Each half carries its
  own state word (linked / not linked / unknown), tooltip and one direct line to the matching half of the linked lane
  (solid green linked, dashed muted not linked, amber unknown); a lane's link line runs straight from the centre of its
  half to the centre of the target's half, crossing lane boxes, heads, labels and other lines as needed, drawn above the
  lane boxes and under the pills and buttons. The line is picked along its own straight segment (a transparent strip over
  it, keyboard-focusable), and a half and its detail cover the links that start from it and the incoming ones that point
  at it (an incoming row names its caller, e.g. planning-ui → aggregator). Picking a half shows only that environment's
  link rows, naming each thing once and keeping its actions, live and cluster result; an environment with no link says
  so in one sentence instead of repeating what a row already says.
- **Change-wide steps live on the trunk; a lane keeps only its repo's own steps.** In OpenSpec Overview, Apply and
  Update Specs act on every repo, so they are slightly larger trunk dots between Review and Sync; lanes carry Commit,
  Push, PR, CI, Link and Merge only. A step detail goes straight to its actions and checks: it never restates the
  dot's prose sentence (that stays in its tooltip) or the task bar (that stays at the top of the column), and it grows
  to show all its content instead of scrolling inside itself, with the lanes below moving down by its measured height.
- **A References card ends the turn's response, never sits inline.** A `howl​-refs` block written inside an agent reply is
  collected for the whole turn and drawn at the end of the response with the turn's last answer item (beside Related
  sessions, before any hoisted Next steps), or at the bottom of the thread while the turn has no answer yet or work
  followed its last answer. Its blocks are shown once each in the order written, even from a folded process step or
  lifted prose, skipping hidden repeated replies; the reply's own tail carries the generation time, not the
  References header. A `title:` line is read with or without a `---` separator, defaulting to "References".
- **Related sessions and next steps come with the final response.** While a turn runs or waits on the user, none of its related
  sessions, linked sessions or next steps are drawn, also not above a message that joined the turn on the way; the tool rows and
  the log still name the sessions the work touches. A turn that ended without a reply shows them at the bottom of the thread.
- **Blocks under a reply cost a line, not a panel.** Related sessions are one chip per session on the label's line, and
  next steps one line per step; what a line leaves out (the relation, the full hint) is in its
  tooltip, or opens when the row is picked. Do not repeat in a row what its tag already says (the stage of an OpenSpec
  session, "linked").
- **Suggested prompts are for an empty session.** Once the conversation has a message (or after a view the user
  cleared, it is empty again), the replies' own next steps lead on. A clean Change Master lists them in its empty
  card's ask list instead of a strip above the composer.
- **A stage's runs are newest first.** Sessions of one OpenSpec stage sit together in stage order, the newest on top;
  finished older runs of a check are archived when a newer one starts.

## 4. Controls sit next to what they act on

- **Locality.** An action lives on the row, header or message it changes: "go to" inside the tool row, link/unlink on
  the row it links, return-to-session in the chat header near the prompt. Not in a toolbar elsewhere, not in a
  separate dialog.
- **Inline over modal.** Edit in place (a stage's prompt opens in the composer, a choice is reworded inline). Use a
  dialog only for something that needs the whole screen (a diff, all PR comments) or a destructive confirmation.
- **A prompt that starts a session is edited in that session's composer, never in a modal.** The engine composes it,
  the composer holds it, and the user edits and sends it there; a dialog that exists only to edit the prompt is a
  second composer. A stage that offers "Edit prompt first" opens the draft composer, not a form. A code check runs
  as a configured check (its ticked chip), never through a composer draft.
- **The files of one folder share one modal.** A runbook and the env.json it describes are the same folder's files: the
  overlay carries a quiet two-part switch (Runbook | env.json) beside its subtitle, shows the chosen file in the same
  editable body with its own Save and its own unsaved state, and keeps the other file's draft while you look, asking
  once on close if either is unsaved. Never a second dialog for the sibling file.
- **An overlay scrolls its document, never the modal.** A document viewer or editor (a runbook, a log, an artifact, a
  resource, the PR comments, Clarify questions or a check result) is a fixed frame about 80% of the window height
  (`--modal-viewer-h`): its head and the file's own head (path, unsaved mark, Save) stay put, and the document inside
  is the one scroller — the code area for a text file, the rendered surface for Markdown. A wheel anywhere over the
  overlay, including the header, padding or gutter, scrolls that document; the frame itself never scrolls and nested
  scrollers never chain. Small confirmations, pickers and forms stay content-sized instead of opening an empty tall
  frame.
- **A log opens over the chat, never instead of it.** Reading a history — a change's Clarify questions and
  answers, a pull request's comments — is a modal over the page (centred, its own header with the copy and close
  actions, the list scrolling inside), so the session the question came from stays behind it and is still there
  when the modal closes. Swapping the middle pane for a log loses the chat and the draft the user was writing.
- **A link's unlink asks first, in the row's own popover.** Linking is one press (it names its value in the tooltip);
  unlinking writes a value back and may restart a deployment, so the press opens the row's facts and one sentence
  saying exactly what it will write (and the restart it causes) with a confirm. Never `window.confirm`, never a modal,
  and the confirm stays a quiet row action rather than a second emphasis.
- **Discarding uncommitted changes asks first, in one dialog.** A file's discard is an `undo` icon on its own row beside
  the button that opens it; "Discard all" is one quiet ghost button beside the fold link, set apart because it is
  destructive. Either press opens the app's confirmation dialog naming the file, or the checkout with its file count
  and +added −removed, and saying the changes are lost for good, with Cancel focused — never `window.confirm`, and
  nothing is thrown away on a first press.
- **A repo's deploy mode is a labelled three-state control, not a bare icon.** The Code row says "Deploy mode" until
the user picks one; pressing it opens a small popover with Automatic (the control becomes "Deploys on push", pressed)
and Configure (it becomes "Manual deploy", empty, and opens the workflow picker). Pressing "Deploys on push" opens the
popover with Configure to switch to a manual deploy; pressing "Manual deploy" opens the workflow picker directly —
the repo's dispatchable GitHub Actions workflow, its inputs, the branch and the run's state, with "Deploys on push
instead". The check mark only ever marks the mode the repo is in: while no mode is chosen neither option is ticked,
and an option offered to switch to is never ticked. Both popover views stay inside the panel — the repo's address
wraps or truncates instead of scrolling the popover sideways. The picker names the repo it deploys to (host and
owner/name, fixed by the repo's scope: it never picks a different remote) and offers only that repo's dispatchable
workflows. Only a manual-mode repo whose pushed work is out
of date offers "Mark deployed" beside the control — the labelled button where the row has room for it, the same tick
icon with that sentence as its tip in a narrow row such as the graph's lane box — and a newer push clears the mark; a
repo with no picked mode gets no manual-deploy warning and no next step. The graph's lane box carries the same control.
- **Choosing a row is the answer.** In a list of repos or pull requests, clicking a row adds it: no second "Next" or
  "Add" press after the choice. The way out of an inline form is a small ✕, not a word-sized Cancel. List rows are one
  line (name bold, owner and description dim after it), never a two-line card per item.
- **A stage session has no title.** Its row in the Workspaces rail is the stage tag and a compact age of when it last did
  something (`now`, `5m`, `3h`, `2d`: no "ago"); a newer run of the same stage of the same change strikes the older ones
  through. The launched stage rows under a lead show the same compact age. A hover session card keeps the grammatical
  sentence ("last changed 5m ago").
- **Selecting text offers Quote and Quote with note wherever text is read** (ADR-0091). The chat thread, an artifact
  reader and My Notes all show the same floating bar (`QuoteSelectionBar`) over the highlighted text (nothing for a caret
  or a one-letter selection): `Quote` puts the passage in the quotes strip of the next message and says so in a toast;
  `Quote with note` keeps the passage marked and opens a small note box by it, where Enter adds the quote with its note
  (the view does not move), Shift+Enter starts a new line and Esc cancels. The file viewer's `Quote lines` has an `Add
  note` popover beside it. Esc clears the selection. A new surface that shows readable text copies that pattern
  instead of adding its own quote control.
  Text selected in a pull request's files goes to that review's chat: the side panel opens on Chat with the cursor in
  the message box, which is the confirmation (no toast), and code is quoted with its path and line numbers.
- **A pull request's files sit inside its card.** In PR Reviews the changed files are listed indented under the pull
  request they belong to. Opening a pull request folds away the files of the others, except those of the same Jira
  issue already opened, which stay until the user goes to another issue or to a pull request with none.
- **An agent selector lists names only.** An agent's description (its frontmatter) is never written under or beside its
  name: it is the option's tip (`tip` on a `Select` option), still matched by the filter.
- **A diff's line number shows that it takes a comment.** On the line under the pointer the number turns into a filled
  button with a comment-and-plus mark, and its tip says to click or drag over several lines.
- **Selected code takes one comment on all its lines.** With text selected over several lines of a file, the button
  shows the range (`117–120`), stays on the last of them without the pointer, and comments on the whole range.
- **Every quote of a draft sits in one strip above the composer, with its own note** (ADR-0091). Quotes from the chat,
  files, artifacts and My Notes line up in the order they were taken, one row each: source icon, a one-line excerpt,
  a quiet `Add note…` (or the note, edited in place under the excerpt) and a remove button. A message can be quotes and
  notes only. In the sent bubble each quote is a muted excerpt with its note under it, then the message text.
- **A quote takes the reader back to where it came from.** Clicking a quote (inline in an older prompt, a quote block in
  a sent message, or an excerpt in the composer's quotes strip) scrolls the thread to the quoted message, centred, and flashes it; a file or artifact
  quote opens that tab instead, and a passage of My notes (marked with the notes' pen icon) opens My notes. A chip whose source message id is stale or missing falls back to matching the quote's
  opening words against messages' own prose (not chip labels, not the prompt holding the chip, and earlier messages
  first); only when no message holds the passage does it say the message is no longer in the conversation.
- **A list's bulk select covers every row it lists.** The rail's select mode includes the PR review rows of a workspace
  and of No workspace, not only the ordinary ones; archived rows stay out, their header having its own trash. Entering
  it opens the groups it acts on, and folding one takes its rows out of the selection: never a ticked row off screen.
- **The rail selects like a file explorer.** Ctrl (Cmd on macOS) + click on a session row ticks it and starts select mode
  when it is not on; Shift + click ticks the rows from the last one clicked to this one, in the order on screen (rows of
  a folded group are skipped), and Ctrl + Shift adds that range to what is ticked. With no row clicked yet (select mode
  off, or just started), Shift + click measures from the open session, so it starts select mode with that whole range
  ticked; when the open session is not among the rows on screen it ticks only the clicked row. Inside select mode a plain click
  still toggles one row, and Ctrl/Cmd + A ticks every row on screen unless the user is typing. Outside select mode a
  plain click opens the session. Shift + click never stretches a text selection over the rows.
- **The Session artifacts list deletes in bulk, with a count.** Select ticks cards (Select all / Select none, Esc or
  Cancel leaves) and Delete removes them; Delete all removes every artifact the panel lists. Both ask first through
  `confirmAction`, naming the count, and delete nothing without a yes. The toolbar shows only while the index has
  two or more artifacts; the Workspace artifacts tab has no bulk controls.
- **A permanent lead is cleared from its rail row too.** The Workspace Master and Change Master cards' ⋯ menu carries
  Clear… (the same Clear view / Delete history dialog as the chat header's Clear… button): they cannot be archived or deleted, and Delete
  history clears the conversation in place so the lead stays in the rail, empty, with its place and settings; its own
  cost and token totals reset, while a Change Master's spend stays in its change's total (ADR-0051).
- **An archived change keeps its Change Master, read-only.** An archived OpenSpec change that still has sessions shows
  its Change Master card in its rail group even before one exists; its card opens a fresh empty Change Master when
  none is there. The archived change's Change Master offers no stage actions and no stage-oriented example asks (only
  its read-only suggestions), and no stage can start for it.
- **Fewer options, not more.** If an option exists only for an edge case ("Apply now", "Dismiss", "Continue on another
  backend"), remove it. A good default beats a toggle; a setting nobody changes is a toggle to remove.
- **A panel with the room lists its actions; ⋯ is for limited room.** Where a surface has the space (a step's panel
  under OpenSpec Overview, a details pane, a settings section), its actions are visible buttons that say what happens,
  and an action that cannot run yet stays listed with the whole sentence saying why beside it. Keep a `⋯` menu for rare
  secondary actions or a place too narrow to hold them, never for a panel's main actions (or its only one), and never
  offer the same action both as a button and in the menu.
- **Undo beats a question, and one dialog asks the rest.** What can be undone (archiving a session) happens at once with Undo in its
  toast. What cannot is asked with `confirmAction`: it names the thing, says what is lost and what stays, focuses Cancel and repeats
  the verb on the red button. Never `window.confirm`.
- **One Settings page, two scopes.** Settings has one list of sections; the switch at its top picks every workspace or the open one and
  keeps the section (ADR-0031). A new setting goes in a section there, never on a page of its own.
- **Clicking a backend switches it at once.** In Settings → Models, the choice saves immediately (the clicked button shows
  busy while saving) and its key field, model list, defaults and stage table follow that backend; there is no Apply.
- **A settings tab that needs attention carries a warning/error mark; the Settings button carries the worst.** The
  owning section shows the mark (missing Jira URL is a warning; missing/invalid GitHub CLI,
  unusable backend or no usable model is an error), and the TopBar Settings button shows the worst with every issue in
  its tooltip. Healthy Settings show nothing.
- **OpenSpec configuration is one app-wide list in Settings → OpenSpec.** Stage personas, models, efforts, context sizes,
  prompts, skills, custom stages and optional-stage switches serve every OpenSpec workspace from the one **Stages** card
  (each stage's persona, model, effort and context sit in its row, its prompt and skill open under its name; the same
  four are never asked in a second place); there is no
  per-folder / library split. The workspace's OpenSpec artifacts tab keeps only files (no Validate / Settings / Memory
  tools): validation lives in the same Settings tab, and a workspace's memories stay in its own Memories tab.
- **A tab's warnings tuck under its icon.** The workspace Source control tab's marks (uncommitted, unpushed, open
  comments…) are smaller than the tab's own icon, sit low right beside it and close together, never growing the
  tab's height or pushing its neighbours. The tab's description lists them all and each mark has its own tooltip.

- **Places on the left, attention on the right.** The top bar has the pages on the left; on the right only what needs the user, Search,
  help and Settings. Rare things wait in the ? menu or in search, Ctrl P (ADR-0033). Everything that waits for the user, in any workspace, is
  in Needs you.
- **The Copilot plan's usage is always in view, and small.** Beside the backend under the app's name: `(N% used)`, on every page, turning warning and then danger as it runs low (with the Copilot mark when the backend is another
  one). The exact figures and the reset date are in its tooltip. It is shown once, there (ADR-0073).
- **A view shows its name.** Workspace tabs are icon and word. What does not fit or is rarely used is under More, and the open view always
  shows as a tab. OpenSpec validate is under More: the change
  carries its result as a badge that opens it (ADR-0077).
- **A picture in markdown opens full screen on click** (ADR-0115), is at most 420px tall in text, and one that cannot load keeps its words.
- **Artifacts say whose they are.** OpenSpec artifacts are the change's files, Workspace artifacts what every session published,
  Session artifacts what the open session published.
- **The side panel appears only when it has something to show.** A folder workspace has no side panel (and no collapsed
  strip) until its open session publishes an artifact or a link opens one in the panel; its remembered open state and
  picked tab apply when it appears. An OpenSpec workspace with work in it keeps the panel for OpenSpec Overview, with
  the Session artifacts tab only when the open session has something in it. Workspace artifacts stay in the Workspace
  artifacts view (ADR-0049).
- **A shortcut is in the list.** `?` shows every one; add yours to `lib/shortcuts.ts`.
- **Everyone can send feedback.** The top bar's `Provide feedback` button, between Settings and the ? menu so early users see it, always shows. Without `gh` (`/api/hosts` `available.gh`), or after `gh` failed, the dialog opens GitHub's filled-in new-issue page in the web browser and keeps the draft. Its dialog keeps the draft when it is closed and reopened or the app reloads, and when opening the issue fails (the button then says `Try again`); only an issue that exists clears the draft, and the dialog then shows the issue's link.
- **The app version carries its release notes.** `Release notes` in the top bar's ? menu names the version on every build and opens a modal with the GitHub release notes of the version shown, rendered as Markdown, with a link to the release on GitHub. A source checkout shows the latest published release's version instead of the placeholder version in its own package.json (falling back to it when GitHub cannot be read); a published payload shows its own version.

## 5. Big, honest click targets

- **The whole row is the target.** A click anywhere on a workspace row toggles it, on the first click; a collapsed
  strip is clickable along its whole length; a panel's title collapses it, not only its arrow; the whole context
  readout opens the details.
- **Enter takes Next in a question wizard.** In a batched question card, Enter on a choice or the question block does
  the Next action while another question waits, or submits on the last one (it never just re-toggles the focused
  choice); the note editor takes the same two actions, and Back and the other controls keep their own keys.
- **Things that look like links are links.** A PR URL, a file in inline code, a session id: clickable, and they go to
  what they name. A hover card may preview it.
- **A branch with a pull request links to it.** The session header's branch chip keeps its quiet look and gains a small
  `PR #<number>` marker with the pull-request glyph beside the branch name when the branch has a pull request (any
  state). The chip is then a link that opens the PR in the browser, with a pointer cursor, an accent underline on hover
  and focus, and the tooltip "Open PR #<number> on GitHub"; a branch with no PR, no remote or no answer yet keeps the
  plain branch label.
- **A chosen orchestration pattern is announced by one quiet card with a fixed explanation.** A `howl-approach` block
  announces a pattern the agent chose on its own judgement and is about to run — it is information, not an approval
  prompt (no buttons; agents ask the user only when the choice is genuinely theirs, they do not know the preference, or
  the cost is significant). The compact card shows the pattern's title and one-line summary from the catalog
  (`@howlness/protocol`) plus the agent's "why here" reason; hovering or keyboard-focusing it shows the full
  deterministic explanation (what it is, when it fits, when not and its cost, how howlness runs it today) in the app's
  own tooltip (`data-tip`, never a native `title`); the agent's text never writes that explanation. Later phases add a
  run card with a stop control so the user sees and controls a pattern in flight without being asked for every one. An
  unknown or missing pattern id is not a card: the block stays plain code or text, with nothing lost (the same honesty
  as a missing file reference).
- **A running orchestration pattern shows one live run card with a Stop button.** A native orchestration run
  (`run_approach`) is one compact card in the session history, styled as a framed card: the pattern's title and
  state, its reason, each participant row (role, aspect or model, live state, cost when known), total spend, and the
  result — a verifier verdict with the builder's report and the verifier report, council proposals with their real
  models plus the anonymous vote tally and recommendation, specialist findings ordered by severity, or for the
  worktree-backed patterns one row per attempt or lane (name, model, live state, diff stat `+`/`−`, and for
  best-of-n the eval's pass/fail chip with its command and a short output excerpt). The unique best-of-n winner
  carries a Winner badge. The result says applied to the base working tree (with the applied files in a collapsible
  detail) or Not applied with the guard that stopped it — tie, no passing attempt, eval timeout/error, failed
  participant, base changed, lane conflict or apply failed — in the warn tone, with the kept worktree and branch
  paths shown on each attempt/lane row; a Needs attention run carries the warning icon and tone and never looks like
  success. Long detail sits in a collapsible section; nothing repeats the approach card above it. While it runs the
  card carries a Stop button (kit `Button`, its tooltip from the kit, never a native `title`) that stops the run's
  participant sub-agents and evals and keeps partial results; stopped, interrupted and failed runs say so with what
  they had. It wraps at narrow widths and never overflows the pane.
- **A file reference that does not exist stays plain text.** An inline path or a markdown file link becomes a link only
  when the file is there, by the same resolution its hover card and click use; when it is not, it stays plain code or
  text with no accent underline and no hover card (a file item in `howl-refs` stays a plain label, not a dead button).
  Until the answer is in, it is plain too, so a missing file is never briefly clickable.
- **A file preview shows numbered source lines, markdown included.** A file reference's hover card and a reply's file
  block show a markdown file as its numbered source (raw text, syntax-highlighted like every code file) with the linked
  lines highlighted and the same show-more controls, so the numbers match what the agent cited; the formatted markdown
  view stays in the Files tab (and in artifact viewers).
- **Every icon has a label.** `IconButton`'s `label` is its tooltip and aria-label. Use the app's own tooltip, never a
  native `title` on top of it. On a plain element (an icon, a mark, a tag) the hover text is `data-tip="…"`, never
  `title="…"`: the browser's own tooltip can show beside the app's. `lib/ui/nativeTitle.test.ts` fails when a file
  gains a native `title=`.
- **A tip appears at once where the targets are small.** The app's tooltip waits 350 ms, which is right over a page; a
  dense screen of glyphs (the OpenSpec Overview) says `data-tip-immediate` (or `immediate` on a kit control) and the
  label lands with the pointer. A disabled control still shows its tip — the tooltip resolves what is under the
  pointer, because a disabled element fires no `mouseover` — so a disabled action is never left unexplained.
- **A tip stays up while the page moves under it.** A streaming log scrolls itself and a re-render can re-apply a
  `title` or replace the node: while the target is still under the pointer and on screen its tip stays, placed
  against its new position. It goes only when the target slides out from under the pointer, leaves the page, or the
  pointer leaves.

## 6. The user stays in control of the view

- **Never move the user.** Do not switch session, scroll, collapse or expand on the user's behalf because something
  arrived late or a turn finished. Keep scroll position per thread and fold state as the user left it.
- **Following the log stops only when the reader leaves it.** A streaming turn keeps the end in view: a chapter
  folding, a row being replaced, a layout change or a programmatic scroll never stops it, and a short upward nudge
  (under `FOLLOW_STOP_PX`, about five lines) settles back at the end. Following stops only when the reader clicks
  in the session (text, a fold head, the scrollbar) or scrolls up a significant amount; then "Latest" (or "Follow
  the agent" while it works) shows, and only scrolling to the bottom, clicking it or sending a prompt follows again.
  It stays hidden while the view is still following.
- **Never blank on refresh.** A panel keeps its old content while it reloads; an empty response that looks like
  "everything is gone" is ignored until confirmed. A remounted card keeps its last state.
- **A pane with nothing to show yet waits with the spinner.** No session selected, a view still loading: the pane
  shows the app's spinner, quiet in its middle, never an empty-state card with action buttons — those live in the
  header or the rail, so the pane never flashes a choice the reader did not ask for.
- **A refresh is quiet.** Coming back to the window (alt+tab) reloads what an open reader or modal shows in the
  background: no "Reading…", and the view is touched only when the content really differs. Key effects on the
  identity of what is shown (scope, change, check), never on an object the app re-creates on every refresh.
- **A guard warns, it does not block.** When a run is risky but legitimate (a check on uncommitted code), say so next to the
  button that starts it, with what to do about it; never refuse, because the app's own flows rely on it. Tell the agent
  the same thing in its prompt and the tool result.
- **A list of versions is grouped by what they version.** Reviews, runs and the like are one block per repo, newest
  first; a newer one replaces the older, which stay readable but struck through and dimmed.
- **Show the work honestly.** The final reply stays visible; folding is for steps, never for the answer. The one part
  of a reply that starts folded is its "Technical details" block (ADR-0026), drawn from the `howl-details` fence or the
  HTML `<details><summary>` form models also write (a whole element outside code; anything else stays text), and a failure, unfinished work or a choice
  made for the user is never only in there. A question card folds its technical background the same way. When
  something failed, say why in one sentence, in the row where it failed. A reply the model writes again after
  bookkeeping calls (the next-step check, plan updates) keeps one answer row with the latest wording instead of printing
  a second answer; other distinct replies in the same turn stay visible.
- **The log tells the work in plain words, in one view (ADR-0067).** Steps are grouped into chapters titled with what the
  agent said it would do, and closed with what it found. A chapter opens from its head and a step opens the call as it
  ran: there is no second, denser mode. A chapter never opens or folds by itself; the running one shows its newest three
  steps while closed. Raw commands, paths and output appear only in an opened step or a tooltip. Only a decision the
  agent made is a filled block. The free space right of the text names the files a chapter touched, changed ones first,
  and goes away when it is narrow: nothing is said only there.
- **Sub-agents and messages between sessions show where they happen, by their real names (ADR-0068, in part ADR-0085).** A
  sub-agent is a line of the chapter that started it, visible while the chapter is closed; a click on it goes to the
  sub-agent in the side panel's Sub-agents tab, and the line does not fold open. What it needs from the user is answered on
  that line. A message to another session and its answer are one entry. The words sub-agent, session, Workspace Master and
  background command explain themselves on hover (`Term.svelte`): never replace them with a softer synonym, and never call
  a sub-agent a session.
- **Optimistic and immediate.** A sent prompt appears at once, before the engine confirms it. A click reacts in the
  same frame (pressed state, spinner via `busy`). Moving, renaming, archiving, deleting or removing something, answering a
  permission and changing the queue show their result at once too (`lib/optimistic.ts`); when the engine refuses, the change is
  undone and a toast says why. What cannot be undone is still asked about first.
- **A long conversation opens at its end.** Its newest rows are drawn first and the ones above follow while the page is idle
  (`lib/threadWindow.ts`), without moving what is on screen. Anything that looks a row up in the page draws them all first.
- **A new session's draft row becomes the session, in place.** While a session is being composed the rail's "New
  session" row stands where the session will appear (its change's group, Other, or the top of the list). Sending its
  first prompt turns that same row into the real session row; while the engine creates it there is never a second
  copy beside it.

## 7. Words

- Sentence case for labels, tabs and buttons ("Session artifacts", not "Session Artifacts").
- Buttons say what happens: "Open the folder in VS Code", not "VS Code"; "Stop", "Queue", "Run checks".
- Errors and empty states are one plain sentence that says what to do next. No "Oops", no emoji.
- Show full names (model names, branch names, GitHub names as "Given Surname"), cut visually if needed, never
  abbreviated in the data.
- A clean lead session (a Workspace Master or Change Master with no history) explains its job first, then lists
  what to ask it. The empty chat card says what the role looks after (the workspace and its sessions for a Workspace
  Master, one OpenSpec change end to end for a Change Master, and what goes to the other), then "Things you can ask it"
  with 3-4 short example asks written in the user's voice. Both roles list their state-driven suggested actions first
  in that same list, instead of in a strip above the composer, and every entry there is a clickable row that sends its
  prompt. So no example repeats a suggested action, and none names a made-up feature or repo. Ordinary sessions keep
  the one-line start copy.

## PR reviews

- The list holds what the user added. It never suggests pull requests on its own.
- A Jira issue and its pull requests are one group: the issue is a toned band (its key and a PR count, one click opens
  it on Jira), the pull requests hang from it on a hairline rail, and a gap sets one group from the next. Pull requests
  with no issue sit under a "No Jira issue" band once any group exists, so no row floats between groups.
- A band of two or more pull requests has a quiet "Review all with AI" icon button (a small popover: standard or deep,
  then Start). Under the band, one line ("Compared" and its state) opens the comparison: verdict, each pull request,
  each Jira acceptance criterion with the pull requests that cover it, and findings across pull requests. It reads the
  Jira acceptance criteria; when it cannot, a notice at the top of the comparison says why and offers Try again and
  Review anyway. It never posts: posting stays on each pull request, and "Review with AI" there works as always.
- Cost sits in three places only: a chip in the review header, a "repo #n · cost" sub-line on a row, and the Jira band
  total. The Copilot backend counts in credits, every other backend in dollars; with no priced cost nothing is drawn.
- One screen, read top to bottom: the AI's summary, then every file. What the AI found and what people said sit under
  the line they are about; the panel beside the diff lists them, and a click there moves the diff.
- A finding is decided where it is read: Add to review, Edit, Ask AI, Dismiss. Once decided it folds to one line that
  says so and can be undone. Rarer actions wait in its `…` menu.
- Nothing the user writes needs saving: added comments go to their private pending review on GitHub in the background.
  Only a failed save says so. "Submit review" and "Post now" are the only buttons that publish, and both say it.
- A step that failed says why where it was started, with what was typed still there; a toast is for things that
  finished elsewhere.
- The Workspaces rail lists review sessions under their pull request, with the same state words as the PR Reviews list.
  A click on the pull request opens the review, a click on a session opens it in the workspace.

## Reference screens

When unsure, open these and match them:

| Job | Look at |
|---|---|
| A list row with hover actions | The Workspaces rail (`components/ScopeRail.svelte`) |
| A side panel with tabs | `components/RightPanel.svelte` on `SideDock` / `TabDockPanel` |
| Reading code with remarks under its lines | `components/review/ReviewDiff.svelte`, `FileView.svelte` |
| A one-line header with quiet info | The session chat header (`components/ChatView.svelte`) |
| Controls on one row that adapt to width | `components/Composer.svelte` and `Pickers.svelte` |
| Any control, in every state | `/kit.html` of a dev server (`src/kit/Gallery.svelte`) |
| A settings row with one control column | A workspace's Settings (`components/ScopeCapabilities.svelte`) |
| A card waiting for the user | `components/AskCard.svelte`, `ApprovalCard.svelte` |
