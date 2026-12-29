# ADR-0075: Agents are told the approval rules beforehand, and a card says what will happen

- **Status:** Accepted (superseded in part by ADR-0098)
- **Date:** 2026-12-29
- **Sources:** user request in conversation (2026-12-28); the OpenSpec walkthrough of 2026-12-28; ADR-0057, ADR-0069,
  ADR-0072; `apps/engine/src/policy.ts`, `auto-approve.ts`, `apps/desktop/src/lib/approvalText.ts`

## Context

Agents learned what is refused by running into it: each refusal ends a Copilot turn and costs a retry. The model that
checks calls in Auto also judged the quality of an edit and refused ordinary ones. The cards showed raw tool names and
JSON, so the user could not tell what they were allowing.

## Decision

- A session's prompt carries **what runs, what is checked and what is refused in its mode**, only when that changed since the
  last prompt. It says that the rules are no reason to do less.
- The checking model judges **safety only**, never whether an edit is good.
- Ticking the tasks of the session's own change never asks, except in Always ask.
- An approval card says the step in plain words, shows the real change as a diff or the whole command, and can be denied
  with a reason that goes to the agent. All changes answers approvals as well as questions.

## Why / alternatives considered

The user accepted fewer refusals only if agents do not become less capable or more expensive: the text is about 200 tokens,
sent once per mode, against a refused turn and its retry.

## Consequences

A new rule in `policy.ts` or `auto-approve.ts` belongs in `approvalGuidance` too, or agents run into it again.
