# ADR-0092: Default to Copilot Fusion High and pool ACP servers by tier

- **Status:** Accepted
- **Date:** 2026-12-29
- **Sources:** howlness issue #1, item 2 and the user's tier choice (2026-12-29), [Copilot CLI #5354](https://github.com/github/copilot-cli/issues/5354), [Copilot backend](../COPILOT-BACKEND.md)

## Context

Copilot CLI 1.0.124 added Fusion launch flags. On 1.0.130-15 the ACP catalog still offered Auto twice,
rejected Fusion as a model id and exposed no tier option. The CLI routed Auto through the tier set at launch.

## Decision

Use Copilot Fusion High as the built-in Copilot choice from CLI 1.0.124. Keep explicit model preferences.
Map saved Auto choices to Fusion and show Standard, High and Max in the existing Effort picker.
Keep legacy Auto on older CLIs. Auto approval's fastest-model choice stays separate (ADR-0057).

## Why / alternatives considered

A single High server would prevent Standard and Max sessions. Starting a shared server on first use of
each tier supports concurrent choices while keeping the common case to one process.

## Consequences

The catalog probe and new named-model sessions use High. Switching tiers moves a session to the target
server after the current turn. The CLI only persists a conversation after a prompt, so create a new wire
session before that point and load the existing conversation afterwards. Revisit the launch workaround
when ACP supports a per-session tier.
