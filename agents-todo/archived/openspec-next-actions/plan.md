# openspec-next-actions

## Goal
1. OpenSpec-specific next-step actions, so an agent inside an OpenSpec folder/change proposes the relevant stage:
   apply, update change, code review, code quality, proposal review, open PR, SonarQube (the optional shipped stage),
   "next stage" (whatever the change panel recommends) and open the change view. Each resolves to the existing
   `startStage`, so gates and clashes still apply. The engine rejects them outside an OpenSpec folder or without a change.
2. Multiselect in the next-steps menu: a click toggles a step into the selection; "Run selected" executes it.
   Split by kind: message-style steps (check, commit, PR, prompt) are merged into one ordered prompt to this session,
   sent first; session-starting steps each start their own session.

## Done when
Both work in the running app (mock model), unit + integration tests added, verify green, landed.
