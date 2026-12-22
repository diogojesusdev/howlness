# ADR-0041: Off Windows, run .ps1 through pwsh and refuse other Windows-only commands with the reason

- **Status:** Accepted
- **Date:** 2026-12-22
- **Sources:** user's answer in the macOS session (2026-12-22); `apps/engine/src/platform-command.ts`

## Context

Hook commands, `env.json` start and stop commands, stop commands of a run and eval commands are free text that may
have been written on Windows. A Mac runs them with `sh`, which failed with "command not found" or worse.

## Decision

Off Windows, a command that starts with a `.ps1` script or `powershell` runs through `pwsh`. A missing `pwsh`, or a
command whose program only exists on Windows (`cmd`, `.cmd`, `.bat`, `.exe`, `taskkill` and the like), is refused
with a message that says so. Nothing is translated, and there is no second, per-system command.

## Why / alternatives considered

The user chose this over letting a hook hold a separate command for Mac: more settings, but one hook file for both.

## Consequences

A command for both systems must be written so both shells accept it, or be a `.ps1` script. Adding per-system
commands needs the user's decision.
