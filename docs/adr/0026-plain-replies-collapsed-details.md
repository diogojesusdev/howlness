# ADR-0026: Replies and questions are written in plain words, with technical details collapsed

- **Status:** Accepted
- **Date:** 2026-12-21
- **Sources:** user decisions in conversation (2026-12-21), after a measurement of the saved sessions;
  `OUTPUT_GUIDANCE` in `apps/engine/src/prompts.ts`, `ask_user` in `apps/engine/src/pi/tools.ts`,
  `apps/desktop/src/lib/components/AskCard.svelte`, `AGENTS.md` rule 8

## Context

The user runs several sessions in parallel and found final messages and questions tiring to read and hard to come back
to: too long, and full of code references they had no context for. In the saved sessions (236 final replies, all from
DeepSeek Flash models) the median reply was about 170 words and one in ten was over 380; about half held something that
looks like a commit id; 10 of 12 saved questions contained code terms. The instructions already asked for plain words, but others
asked agents to say what they checked, report what they verified and link every piece of code.

## Decision

- **The visible part of a report on finished work** says what changed for the user, what they need to do or decide, what
  failed or is unfinished, and which choices were made for them. Failures and choices are never only in the details.
- **Everything else goes in one collapsed "Technical details" block** (`howl-details`), present only when relevant:
  causes, function names, commit ids, test counts, minor unchecked items, unrelated findings.
- **Something not checked is visible only when it matters:** the main result is untested, or the user must check it.
- **Files may be named in the visible part; exact functions and variables only when relevant to the user.**
- **A technical question gets a visible answer** in plain words; only its evidence is collapsed.
- **Questions** are one or two plain sentences with short choices that say what each leads to. `ask_user` takes the
  technical background in `details`, which the question card shows collapsed.
- **It applies to every session on both backends,** and to this repo's own reports, which keep `LANDED` / `NOT LANDED`
  as the first line. A task that asks for a set format or a full document still gets it.
- **It is enforced by instructions only.** New replies are measured the same way before anything stricter is added.

## Why / alternatives considered

- Showing the cause and approach in every reply, or only one line: the first is longer every time, the second makes the
  user open the details too often.
- Always showing what was not checked: seen so often that it would be skipped. Never showing it: "done" could mean
  "done, not tested".
- Having the engine check replies and ask for a rewrite, or having agents fill in separate fields: more consistent, but
  slower or a bigger change. Kept as the next step if the measurement shows too many replies still slip.

## Consequences

- The agent judges what matters, so it will sometimes fold something the user wanted to see.
- Unrelated problems an agent notices are easier to miss.
- An instruction added elsewhere that asks agents to list checks, commits or code in the visible reply conflicts with
  this ADR.
- `details` travels inside the question's `context` as a `howl-details` block, so the stored question has no new field. The
  Copilot CLI asks with its own tool, which has no such field: its sessions get the writing rules only.
