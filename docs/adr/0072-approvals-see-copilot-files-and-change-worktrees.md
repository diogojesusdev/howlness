# ADR-0072: Approvals see every file a call names, and trust a change's own worktrees

- **Status:** Accepted
- **Date:** 2026-12-28
- **Sources:** user request in conversation (2026-12-28); the OpenSpec walkthrough of 2026-12-28 (two changes run with
  Copilot); ADR-0057, ADR-0069; `apps/engine/src/policy.ts`, `auto-approve.ts`, `copilot/types.ts`, `sessions.ts`

## Context

Running two OpenSpec changes with Copilot showed what ADR-0069 left open. The CLI names a file `fileName`, and patches
name theirs in their text, while the approval rules read only `path`: in Allow all an edit of `.env` passed, "Always
denied" paths did not hold, and every ordinary edit was judged. A stage started with its button is recorded as the
user's message, so howlness's own "do not write the code yourself" counted as the user forbidding the work, and Apply
could not write a line. The code lives in worktrees outside the session's folder, so edits there were judged as well.

## Decision

- The file rules (protected paths, "Always denied" paths, the notes folder, untrusted content) apply to **every file a
  call names**, under any of the CLI's names and in patches, in every approval mode, Allow all included.
  Changing a protected file by its relative path (`.env`) is refused like its full path. Reading one by its relative path
  keeps following the mode and the untrusted-content rules.
- **The worktrees howlness made for a change's code repos count as the folder of that change's sessions.** A checkout of
  the user's own that happens to have the branch does not.
- The first message of a stage the user started is marked as **text howlness wrote and the user sent**: the work it asks
  for is the user's word, but what it says about which agent does the work never blocks a call.

## Why / alternatives considered

- **Marking the stage text as howlness's note only** was not chosen: it would stop clearing what the user did ask for by
  starting the stage, such as opening the pull request.
- **Removing the sentence from the stage text** was not chosen: it is what makes Apply delegate.

## Consequences

- Allow all refuses edits of protected files on Copilot, which it used to let through.
- A session of a change, also one that read untrusted content, edits that change's code without being asked.
