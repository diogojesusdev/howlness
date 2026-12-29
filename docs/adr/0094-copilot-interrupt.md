# ADR-0094: Offer an explicit interrupt and continue action for Copilot

- **Status:** Accepted
- **Date:** 2026-12-29
- **Sources:** GitHub issue #1 and the user's implementation choices on 2026-12-29

## Context

Copilot ACP cannot inject a user message into a running turn. Queueing a correction can leave a long task
working in the wrong direction.

## Decision

Alongside the queue behavior of ADR-0053, offer Interrupt and continue for a running Copilot turn with a draft.
Cancel that turn and wait for ACP to settle before starting one new turn in the same session. The new user message
takes precedence. Frame the interrupted request as context and require inspection of existing changes and side
effects. Enter still queues. Stop never requests a continuation and can revoke a pending one.

## Why / alternatives considered

Replaying the original request could repeat an external action. A separate action preserves the choice to queue
without interrupting work or stop without restarting it.

## Consequences

This costs another turn. If cancellation cannot be confirmed, keep the draft available for a deliberate retry.
