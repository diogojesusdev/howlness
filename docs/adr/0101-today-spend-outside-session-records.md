# ADR-0101: Keep today's spend outside session records

- **Status:** Superseded by ADR-0103
- **Date:** 2026-12-30
- **Sources:** The user's daily-spend request; ADR-0051; ADR-0099

## Context

Session totals are cumulative, and clearing history resets them. They cannot distinguish spend from yesterday, and deleted or cleared sessions no longer contribute to a sum of current session records.

## Decision

Keep the current local day's dollar and Copilot-credit totals in `daily-spend.json` in the app data folder, separate from session records. Add reported costs as they arrive. Send the current total to the UI on startup, after new spend, and at midnight. The UI converts credits using ADR-0099's display rate.

## Why / alternatives considered

Summing session records loses deleted and cleared spend and cannot split sessions that cross midnight. A timestamped event ledger would retain more history and allow re-bucketing, but this display only needs the current day's sum. The daily aggregate keeps the persistent data small.

## Consequences

- Today's recorded total survives session deletion, history clearing and engine restarts.
- Earlier spend cannot be reconstructed if its session history was deleted or cleared.
- Costs are assigned to the local date when recorded. Changing the computer's time zone does not reclassify earlier costs.
