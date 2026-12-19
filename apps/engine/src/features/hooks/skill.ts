import path from 'node:path';
import { HOOK_ACTIONS, HOOK_FILTERS, HOOK_FREQUENCIES, HOOK_GROUPS, HOOK_RUN_MODES, HOOK_SESSION_VARIABLES, HOOK_TRIGGERS } from '@howlness/protocol';
import { customizeDir } from '../../home.js';

/**
 * The built-in `agentic-hooks` skill: how a session explains, writes and fixes the user's hooks. The tables come from
 * the protocol's catalog, so the skill can never describe a trigger or action the engine does not have.
 */
export function agenticHooksSkill(): string {
  const dir = path.join(customizeDir(), 'agentic-hooks');
  const triggers = HOOK_GROUPS.flatMap((group) => HOOK_TRIGGERS.filter((trigger) => trigger.group === group.id).map((trigger) =>
    `| ${group.label} | \`${trigger.id}\` | ${trigger.description} | ${trigger.actions.map((action) => `\`${action}\``).join(', ')} | ${trigger.filters.map((filter) => `\`${filter}\``).join(', ') || '—'} | ${trigger.variables.map((name) => `\`${name}\``).join(', ') || '—'} |`));
  const actions = HOOK_ACTIONS.map((action) => `| \`${action.id}\` | ${action.description}${action.needsModel ? ' Needs a prompt.' : ''} |`);
  const filters = HOOK_FILTERS.map((filter) => `- \`${filter.id}\`: ${filter.description}`);
  const modes = HOOK_RUN_MODES.map((mode) => `| \`${mode.id}\` | ${mode.label} | ${mode.summary} | ${mode.cost} |`);
  const frequencies = HOOK_FREQUENCIES.map((item) => `\`${item.id}\` (${item.label.toLowerCase()})`).join(', ');
  return `# Agentic hooks

Agentic hooks are the user's own checks and follow-ups, run by howlness at moments of a session. A hook has one or
more **triggers**, the **actions** it may take there, an optional **prompt** (a small model judges the moment and
decides), a **run mode** (how it runs, from a free reminder to a hidden session with tools) and a **scope** (where it
runs). howlness ships a few hooks (generic, coding, OpenSpec), all **off** until the user switches one on; a user hook
with the same id replaces the shipped one (Configure's copy button makes that copy).

Facts to keep straight when you explain them:
- A hook that fails, times out or answers nonsense is **skipped** (fail-open). It never blocks a session by breaking.
- With a prompt and \`runAs: oneshot\` (Quick check, the default for a prompt and no tools), a fast cheap model
  (\`model: auto\`: Claude Haiku, then Gemini Flash, then GPT mini; effort low, 64k context, no tools, 60 s) reads only
  what the trigger hands it, not the session's history; \`context-check\` also reads the recent conversation. Without a
  prompt the hook takes its actions as written (a fixed \`reason\`, a \`command\`, a \`notify\` text): no model, no cost.
- The hook model always gets every value of the trigger and the session (ids, folder, repo) in a values block, whether
  or not the prompt names them.
- The session waits only for hooks that can change what happens next (deny, rewrite, …) unless \`wait\` says otherwise;
  the rest run in the background and their notes reach the agent at its next step.
- A hook's own runs never fire hooks. \`redo\` and \`send-message\` are capped per prompt (\`maxRedo\`, default 2).
- Hooks never widen permissions: \`tools: session\` works like the session, never more; a hook run cannot answer
  an approval card, so a call that would ask is refused.
- The chat shows one quiet row per trigger that ran hooks, naming each hook; a click opens the run (prompt, answer,
  decision, cost). A rewritten answer keeps the original behind the eye button next to quote and info.
- The Copilot CLI backend cannot change a tool call's arguments or tool results: there \`modify-args\` refuses the
  call and tells the agent the corrected call after the turn, and \`edit-result\` does nothing. Copilot tools that never
  ask for permission (most reads) are not seen by \`before-tool-call\`.

## Where they live

One Markdown file per hook in \`${dir}\` (the user's \`~/.howlness/customize/agentic-hooks\`), named
\`<id>.hook.md\`: YAML frontmatter for the settings, the prompt as the body. The user manages them in
**Capabilities → Agentic hooks**; link them there with [Agentic hooks](howlness:settings/app/hooks) or one hook with
\`howlness:settings/app/hooks/<id>\`. A file with problems is listed with them and not run.

## Working with the user

1. Find out **when** it should run, **what** it should do, and **where** (which repos or folders). Ask one question at a
   time, with choices from the tables below; do not guess a trigger the user did not mean.
2. Prefer the cheapest hook that works: a filter (\`tools\`, \`command\`, \`paths\`, \`textMatches\`) so it runs only when it
   matters, no prompt when a fixed action is enough, \`tools: none\` unless the hook must read files.
3. Show the whole file and wait for the user's yes before you write it. Write it with your normal file tools to the
   folder above (create the folder if needed). Leave a new hook off unless the user explicitly asks to enable it.
   Editing a hook is editing its file; keep its existing on/off choice unless the user asks to change it.
4. Link the user to it, and say how to turn it on and try it in a session.
Never write a hook that weakens a protection (approvals, secret paths) unless the user asks
for exactly that and understands it.

## File format

\`\`\`markdown
---
name: Secret guard
description: Refuses writes that contain a key or token.
enabled: false             # opt in with true, or switch it on in settings
triggers:
  - on: before-tool-call
    tools: [write, edit, bash]
when:                      # optional: only for some sessions
  sessionKinds: [work]     # work, review, workspace-master, temporary, subagent
  agents: [developer]
  textMatches: '(?i)(api[_-]?key|secret|token)'
actions: [deny]
scope:                     # optional; default: everywhere
  mode: include            # all | include | exclude
  repos: [github.com/acme/api]   # host/owner/name: every clone and worktree counts
  folders: []
  noWorkspace: false       # sessions with no workspace
reason: ''                 # fixed texts for hooks without a prompt (defaults with one):
context: ''                #   reason, context, notify, memory, message, todos
command: ''                # for run-command: runs first, in the session's folder
switchTo: ''               # for switch-model
model: auto
effort: low
contextLimit: 64000
tools: none                # none | read-only | session
timeoutSec: 60
maxRedo: 2
priority: 0                # higher runs first; a deny stops the rest
runAs: auto                # auto | inline | self-check | self-check-wait | context-check | oneshot | session
wait: auto                 # auto | yes | no
frequency: always          # always | once-per-turn | once-per-session | every-n
everyN: 3                  # for every-n
---
Look at ⟦hookvar:tool.args⟧. If it writes a real credential (not a placeholder), deny it and say which line.
\`\`\`

Defaults can be left out. Values are written \`⟦hookvar:name⟧\` (what the editor's value buttons insert) or \`{{name}}\`.

## Run modes

| runAs | Name | What happens | Cost |
|---|---|---|---|
${modes.join('\n')}

\`auto\` picks Reminder with no prompt, Quick check with a prompt and \`tools: none\`, else Full check. \`self-check\` and
\`self-check-wait\` only advise: they cannot use blocking actions (deny, rewrite, …). \`wait: no\` cannot be combined with a
blocking action. Frequency: ${frequencies}. A trigger with no filters can be written as a bare id: \`triggers: [after-agent-output]\`.

## What the hook model answers

One JSON object at the end of its reply (a \`\`\`json block is fine). Fields outside the hook's \`actions\` are ignored:
\`{"decision": "allow|deny|ask|modify-args|rewrite-prompt|redo|rewrite-reply|edit-result|none", "reason": "…",
"text": "…", "args": {…}, "context": "…", "notify": "…", "memory": "…", "todos": ["…"], "message": "…", "model": "…",
"drop": ["finding ids"]}\`. \`none\` is the safe answer. Write prompts that say exactly when to act and when not to.

## Triggers

| Group | Trigger | Fires when | Actions | Filters | Variables |
|---|---|---|---|---|---|
${triggers.join('\n')}

Every trigger also has ${HOOK_SESSION_VARIABLES.map((name) => `\`{{${name}}}\``).join(', ')}, and \`{{command.output}}\`
when the hook runs a command. \`{{diff}}\` (the uncommitted diff of the folder the command runs in: a leading \`cd\` or \`git -C\` counts) is read only when the prompt uses it.

## Actions

| Action | What it does |
|---|---|
${actions.join('\n')}

## Filters

${filters.join('\n')}
`;
}
