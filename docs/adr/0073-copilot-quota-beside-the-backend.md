# ADR-0073: The Copilot plan's usage is a short figure beside the backend indicator

- **Status:** Superseded by ADR-0103
- **Date:** 2026-12-28
- **Sources:** the user's request in the session of 2026-12-28 ("the copilot budget usage information occupies too much
  space in text, could we make that info more compact and near the copilot backend indicator on the top left?");
  ADR-0055 (Copilot quota), which this supersedes.

## Context

ADR-0055 showed `Copilot N% used` with a bar among the status text on the right of the top bar. The word `Copilot` and the bar took more
room than the figure, far from the backend name they belong to.

## Decision

- The quota sits on the line under the app's name, right after the backend: `(N% used)`, with no bar.
- In a narrow window the word `used` drops and `(N%)` stays.
- The figure is still the share used; warning at 25% left and danger at 10% left. The tooltip (and the accessible name)
  says `Copilot plan this month: N% used`, the exact figures and the reset date.
- It still shows whatever the app's backend, with the Copilot mark when the backend is not Copilot, and is hidden on an
  unlimited plan or without a figure. The composer does not repeat it.

## Why / alternatives considered

The user asked for less text near the backend indicator, then chose `(80% used)`, without the bar.

## Consequences

Bringing back the word `Copilot` or the bar, moving the figure, or showing it only on the Copilot
backend needs the user's decision.
