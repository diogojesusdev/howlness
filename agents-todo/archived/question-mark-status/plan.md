# Question mark for a session waiting on an answer

## Goal
A session that waits for the user (a question or an approval) is marked in the sessions rail with a question mark, not
the green "working" dot, and every place that marks a session's state agrees.

## Why
The engine publishes a session as `running` while its turn is open, and the turn stays open while `ask_user` waits for
an answer; the summary already carries `hasQuestions` for exactly this. The rail's session rows read `state` alone
(`stateDot`), so a session waiting on the user looked like one that was working. This has to be checked for the plain
session rows, the OpenSpec session cards, the repo/folder header and the group headers.

## Steps
1. Add `StateMark` (`lib/components`): `needs` renders an amber question mark, `running`/`failed` keep the dot.
2. `ScopeRail`: `stateDot` and the scope's `statusOf` use `launchedState` (`hasQuestions` while running = `needs`);
   render `StateMark` in the session rows, the OpenSpec cards, the scope header and the group headers.
3. Use `StateMark` wherever else a session's needs state is marked (lead card, launched list, change picker).
4. Exercise it in the running app with the mock provider (`[ask]`), then run the desktop checks.
5. Move this folder to `agents-todo/archived/` and land through the worktree script.

## Done
With a question unanswered, the session's rail mark is an amber question mark (`?`) instead of the green dot, the
svelte checks and unit tests pass, and the change is landed on `main`.
