# ADR-0067: The session log is one view of plain-word chapters, built from the agent's own notes

- **Status:** Accepted
- **Date:** 2026-12-28
- **Sources:** the user's decisions in the design conversation of 2026-12-28; `docs/UX.md` section 6

## Context

The log showed each turn as one folded line ("Ran 4 commands cd …") and, with a Verbose switch, every raw command. A
developer watching an agent could follow neither what it was after nor why. The user wants people to learn while agents
work, without a new mode, panel or habit, and without a relevant rise in time or cost.

Measured on saved sessions: most Copilot shell calls carry a short description and its agents write a note about every
three steps; PI's shell calls had no description and its agents wrote fewer notes. A live Copilot run confirmed that the
descriptions, the notes and (as bare patch text) the edits reach howlness.

## Decision

- One view for every backend. The Verbose switch is gone; what only it showed (each call, reasoning, passing hooks,
  granted approvals) is inside the chapters. Questions, waiting or refused approvals, hooks that need an answer, errors
  and sub-agents stay in the thread.
- A chapter is the steps between two notes of the agent. The note's plan is its title, and what the next note says was
  found closes it. Without a note the title is the plan step, else a plain summary of the steps. The page never makes up
  a finding.
- A step reads in plain words: the description the agent gave, else words derived from the call. The call as it ran and
  its output are one click away.
- A `Decision:` line in a note is drawn as its own block and stays visible.
- The files a chapter touched stand beside the text when there is room.
- No extra model call. The agents are asked, in the shared instructions, for a short note per phase and for decision
  lines; PI's `bash` gets an optional `description` argument like the one Copilot's shell has.

## Why / alternatives considered

- **A second model that explains the steps:** rejected, it adds cost and delay to every session.
- **Keeping Verbose next to chapters:** rejected by the user in favour of one view that opens in place.
- **"Catch me up", "I know this" marks, guessing games, a code map panel:** rejected by the user as unnatural or as
  more on the screen; the log should explain itself.

## Consequences

- Titles are as good as the agent's notes. Sessions from before this decision are shown the same way, with more
  summaries as titles.
- Notes in other languages title chapters, but splitting a finding from a plan is only done for English.
- The word `Decision:` stays English in every language because the page looks for it.
- Rewording the progress-note instructions, or narrating less, changes what the log shows.
