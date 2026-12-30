# ADR-0099: Show Copilot spending in dollars at one cent per credit

- **Status:** Accepted
- **Date:** 2026-12-30
- **Sources:** The user's request, "On copilot the cost is measured in credits. please start showing in dollars where 1 credit = 1 cent", and choice of dollars only, relayed by the Workspace Master.

## Context

Copilot reports usage in credits. ADR-0006 and ADR-0065 previously required those credits to be shown separately from dollar costs.

## Decision

Show Copilot spending only in dollars, at **1 credit = $0.01**. Add converted Copilot spending to other dollar spending in mixed totals. Keep stored and transmitted Copilot usage in credits.

This supersedes only the cost-display clauses of ADR-0006 and ADR-0065.

## Why / alternatives considered

The user requested dollars and chose dollars only over showing both credits and dollars.

## Consequences

- The dollar figure uses the requested display rate, not a dollar value reported by the Copilot CLI.
- Missing usage remains unreported; conversion does not change the stored data or the hook trigger measured in credits.
