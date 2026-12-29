# Working on several OpenSpec changes at once: what was hard, and what changed

Date: 2026-12-22. The problems were found by using an OpenSpec workspace as a user; all nine improvements below are built,
one commit each.

## How it was tried

A copy of the `deskbook-specs` store with its two code repos and seven open changes, one per state a change can be in:

| Change | State it was put in |
|---|---|
| desk-101 | only `clarify.md` written |
| desk-204 | planned, not reviewed |
| desk-501 | reviewed, verdict REVISE |
| desk-104 | reviewed and approved, 0 of 8 tasks |
| desk-205 | 5 of 9 tasks |
| desk-301 | every task ticked, `verify.md` missing |
| desk-201 | verified, code checks never run |

Five stages were then started at once on five of them, two of which asked a question. The model was the built-in mock:
the screens, gates, sessions and questions are real, what the agents write is not.

## What was hard

1. **Nothing adds the changes up.** OpenSpec Overview shows one change. To learn what seven changes need, you open seven.
2. **Doing one thing to several changes means doing it several times**, and each time the screen moves to another session.
3. **A failed review was nearly invisible.** `desk-501` had a REVISE verdict; Next still said "Review the change and
   write the tasks", and the only sign was one red dot.
4. **Two places disagreed.** `desk-301`'s rail card said it was at Sync while Next said "Verify the change".
5. **Changes are listed as bare ids.** The change picker shows `desk-104`, `desk-205`… with no title and no state.
6. **Next offered checks of code that does not exist.** `desk-104`, with no task done, was offered E2E Validation,
   Code Review and SonarQube.

| The rail, before | A failed review, before | The change picker, before |
|---|---|---|
| ![Seven rail cards that start with the same words](images/openspec-flow/before-rail.jpg) | ![Next ignoring a REVISE verdict](images/openspec-flow/before-revise.jpg) | ![Bare change ids](images/openspec-flow/before-picker.jpg) |

## The improvements, compared

> The All changes tab (improvements 5 to 9) was removed on 2026-12-29: see ADR-0098. The table is kept as the record of the
> comparison.

Clicks are counted from any session of the workspace; opening the All changes tab is one of them.

| # | Improvement | Before | After |
|---|---|---|---|
| 1 | Next leads out of a failed review | "Review the change and write the tasks", or a greyed-out Apply | "Fix the review findings", which can start, with the verdict as its reason |
| 2 | No checks before there is code | Three checks offered at 0 of 8 tasks | Only "Start Apply" until the first task is done |
| 3 | The rail agrees with Next | Sync marked current while `verify.md` is missing | Apply stays current until the change is verified |
| 4 | Change picker with titles and state | `desk-104` | `desk-104 Booking notes field`, its state, and a mark when it waits for you |
| 5 | **All changes** tab | Open each change: 7 clicks to read 7 changes | 1 click: every change grouped by Needs you, Working, Ready and Waiting, each with its reason |
| 6 | Start next steps from the list, one or many | 3 clicks per change (change, Next, Send): 12 for 4 changes, and the screen moves to each session | 2 for one change; 6 for 4 ticked ones, 3 with Select all; the screen stays. A pencil still opens the prompt first |
| 7 | Stop from the list | 2 clicks per session (open, Stop): 6 for 3 | 2 for one change; 3 for all of them, the last being a confirmation |
| 8 | Answer in the list | 3 clicks (open, choice, Send) and one more to go back | 4 for the first question, 3 for each next one, with no going back: your session never leaves the screen |
| 9 | Tell several Change Masters one thing | Open each one, type or paste, send, go back | Tick the changes, write once, send |

| Seven changes at a glance: three ask, one was cut off, three work | Answering in place | Telling three changes |
|---|---|---|
| ![All changes, grouped by who moves each change next](images/openspec-flow/after-board.jpg) | ![The question card under its row](images/openspec-flow/after-answer.jpg) | ![The Tell changes box](images/openspec-flow/after-tell.jpg) |

Numbers 5 to 9 are one idea built in steps: the list says what needs you, and the fix is on the same row. When a fix is
more than a click, the message goes to that change's Change Master, which owns the change and can delegate.

The top bar's Needs you, which landed the same night, lists what waits for you in every workspace. This tab is the other half:
what each change of this workspace does next, and the way to start it.

The number to judge is less the clicks than the last column's "stays": before, each action on another change replaced
the session on screen, and the user had to find the way back.

## Rolling one back

Each number is its own commit, titled after what it does. Any of them can be reverted alone with `git revert`, except
number 5: 6 to 9 live in its tab, so revert those four first. This was tried for each one, with a type-check and the
related tests after every revert.

## What to watch for

- **Start sends without showing the prompt** (ADR-0034). The other stage buttons show it first; the pencil is the way
  to read or change it first.
- **Changes started together share one specs folder.** Each has its own branch there, so a session that switches the
  branch switches it for the others. The tab says so when several are ticked. A specs worktree per change would end it.
- **The agents were a mock.** The flow, gates, sessions and questions were real; how well a real model handles a "Fix the
  review findings" start was not tried.

- **Four OpenSpec browser tests also fail on `main` without these changes**: the `Run 1 check` one in `openspec-extras.spec.ts`, and in `openspec.spec.ts` the Overview column, the Change Master
  with stale checks, and the target repos. Three stop at the same line; the Change Master one
  stopped at an earlier line on `main`, so its later steps could not be compared. They were left alone.

## Considered and left out

- **A "what is missing before archive" checklist.** The Overview's graph already draws every step, done or not; a second
  list would say it twice.
- **Creating several changes at once.** The store's workflow puts each change on its own branch of one specs checkout, so
  proposals running side by side would switch the branch under each other.
- **Renaming the rail's "Change Master" cards after their change.** Seven cards start with the same words, but that layout
  is an explicit rule in `docs/UX.md`; it is the user's to change.
