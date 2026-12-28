# ADR-0071: Add no run commands to the composer; compact a session from the context meter

- **Status:** Accepted
- **Date:** 2026-12-28
- **Sources:** the user's decision on the proposals to make howlness simpler for CLI users (2026-12-28)

## Context

Copilot CLI users type `/model`, `/clear`, `/compact` and `!command`. A review of howlness for those users proposed the same
commands in the composer, where `/` today references files, branches and attachments. Compaction only happened by itself or
from an agentic hook: the user had no way to ask for it.

## Decision

- The composer gets no run commands: `/` stays for references, and there is no `!` shell.
- The user can compact a session by hand. The button is inside the popover of the context meter, not on the composer itself.
- It never interrupts a turn: it is refused while one runs, and a message sent during a compaction goes after it.
- A compaction is counted and marked in the thread only when it really happened.

## Why / alternatives considered

The user turned the commands down and asked for compaction to be available but tucked away with the session's context details.
No further reason was recorded.

## Consequences

Actions a CLI user knows as a command need a visible place in the UI instead. Adding run commands later needs the user's
decision. The chat API of a headless server has the same action (ADR-0048).
