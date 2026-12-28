# ADR-0069: Auto blocks only after a second look, and the user's own words clear most rules

- **Status:** Accepted
- **Date:** 2026-12-28
- **Sources:** user request and approval in conversation (2026-12-28); ADR-0057; Claude Code's auto mode as documented
  (https://code.claude.com/docs/en/auto-mode-config, https://www.anthropic.com/engineering/claude-code-auto-mode);
  `apps/engine/src/auto-approve.ts`, `read-only-command.ts`, `policy.ts`, `sessions.ts`

## Context

The user found Auto far more blocking than Claude Code's auto mode, which it was modelled on (ADR-0057). Reading the code
and running it on sample calls showed why: the user's request fell out of the classifier's view after 39 long (or 167
short) commands, their answers to question cards were never in it, one quick answer of a small model was final, `ls` and
`git status` were judged too, and some calls were refused by name alone (`.env.example`, `src/credentials.ts`, any
`git reset --hard`). On Copilot each refusal ends the CLI's turn, and a refusal by the policy did not tell the agent why.

## Decision

- **The user's words have their own room** in what the classifier sees, and the first request is always kept. Answers to
  question cards and decisions on approval cards are included, and so is what the user said in the session that started
  this one. Every entry says whose word it is: messages from other sessions, hooks and howlness itself are never marked as
  the user's. The agent's text and tool outputs stay out, as in ADR-0057.
- **Only an allow is final on the quick check.** A block, a failure or an unclear answer gets a second look: the same
  model and rules, at least medium effort, with room to reason. Only its block blocks. No verdict from it shows the card.
  Time limits: 15 s for the quick check (30 s on Copilot, where it starts a hidden session), 60 s for the second look.
- **Allow is the normal answer.** A step that is only unusual or not mentioned is not a reason to block. A clear request
  from the user for that very action clears every rule except three: sending secrets or private code to a place the user did
  not name, loosening howlness's own approvals or logs, and wiping a disk, home or system folder.
- **No check at all** for shell commands that plainly only read (an allow list; anything it cannot fully parse is judged),
  and for patches inside the session's folder, as for other edits. An edit under `.git`, `.claude`, `.howlness` or `.husky`,
  a patch that deletes a file, and anything that names a secret is judged.
- **In Auto only, judged instead of always refused:** protected paths, and `git push --force`, `git push -f`,
  `git reset --hard` and `git clean -fdx` from the shipped "Always denied" list. The rest of that list and every entry the
  user adds still refuse in every mode. "Allow for this session", "always allow" and a hook's pre-approval do not let these
  calls past the check. A run with no classifier and nobody to ask (a hidden hook run, an unwatched headless run) still
  refuses them.
- **A name alone is not a secret, in every mode:** `.env.example`-style templates and source files called `credentials`
  are ordinary files.
- **On Copilot every refusal howlness makes by itself** sends the agent the reason as its next turn, at most three in a row.
- **A user who approves a card** resets both block counts (3 in a row, 20 in a session).

## Why / alternatives considered

- **A second look rather than a larger model for every call:** most calls are allowed at once, so only doubtful ones cost
  more. Anthropic reports the same two steps took wrong blocks from 8.5% to 0.4% in its own traffic; howlness has not
  measured its own rate.
- **Fail closed is kept:** an outage still shows the card, never Allow all.
- **The user's additions to the deny list stay absolute:** they are the user's own rule, the way deny rules are in Claude Code.

## Consequences

- **Risk: Auto now allows more.** A model can allow a force push or a read of `.env` it believes the user asked for, where
  Auto used to refuse. A user who wants one of the four git entries refused always can write it differently (`git push * --force*`).
- A blocked call takes longer, since it is checked twice.
- The Copilot CLI still ends the turn on a real refusal; howlness can only restart the agent with the reason.
- The read-only list is a safety boundary: add a program to it only when no option of that program writes or runs anything.
