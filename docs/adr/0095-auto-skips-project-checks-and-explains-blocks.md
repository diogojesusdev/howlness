# ADR-0095: Auto runs the project's own checks unasked, and a block names its rule and a safer way

- **Status:** Accepted
- **Date:** 2026-12-29
- **Sources:** user request in conversation (2026-12-29): Auto "is blocking too much stuff and the agents don't seem to
  receive the exact cause"; ADR-0057, ADR-0069, ADR-0075; `apps/engine/src/project-command.ts`, `auto-approve.ts`,
  `sessions.ts`, `pi/permissions.ts`

## Context

After ADR-0069 the classifier still judged every `npm test`, type check and build, and judged the same command again on
every repeat: each was a wait and a chance of a wrong block, though the classifier only sees the script's name. A block could
rest on a reason that matched no rule. The agent often did not get the cause: calls made through howlness's own MCP tools
on Copilot (`mcp_call_tool`, `start_command`) failed with one fixed sentence for every refusal, and a refusal by an
approval hook was reported as the user's own "deny".

## Decision

- **No check** for the project's own tests, type checks, linters, formatters, builds and dev servers, run as plain commands
  inside the session's folders (an allow list; anything it does not know is judged), and for reading a public `https` page
  whose address carries no query, credentials or secret. As with the read-only list, never once untrusted content made the
  call ask. Installs, commits, pushes, deploys and other scripts are still judged.
- **A call the check allowed is not judged again** in that session while it is exactly the same, until the user says
  something new (a message, an answer, a decision on a card). Calls that throw work away or name a protected file are judged
  every time.
- **A block names one of the listed rules.** A verdict that blocks for anything else is unclear: the second look decides, and
  after it the card. The prompt says to allow when unsure whether a rule matches, and that reading through the MCP servers the
  user connected is ordinary work.
- **The agent reads the exact cause** on both backends: the reason, the rule in plain words and a safer way. PI and
  howlness's own MCP tools put it in the tool's error; for the Copilot CLI's own tools it is the next turn, as in ADR-0069,
  because ACP has no field for it. A refusal by a hook or by a run with nobody to ask says so; only the user's own click is
  called the user's.

## Why / alternatives considered

- **Installs stay judged:** they download and run code from outside the project.
- **Remembering allowed calls for the whole session** was not chosen: the user may since have said to stop doing that.
- **Sending the reason inside the ACP answer** was not chosen: the installed CLI (1.0.130) has no field for it and replaces it
  with its own "rejected by the user" text.

## Consequences

- **Risk:** a project script named `test` or `build` that does something else runs unasked. The agent could already write that
  script and have its name judged; the user can still list a command under "Always denied", which holds in every mode.
- `project-command.ts` is a safety boundary like `read-only-command.ts`: add a program or a script name only when running it
  in the project is ordinary work.
- `approvalGuidance` (ADR-0075) tells agents the new list; keep the two in step.
