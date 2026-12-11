# Copilot free-text answers

## Goal

A free-text answer to a Copilot `ask_user` question reaches the agent. Today, when the user types an answer that is
not one of the offered choices, `elicitationContent` returns `null`, howlness declines the elicitation, and Copilot
tells the agent "the user is not available". The agent then carries on with its own pick.

Copilot's `ask_user` treats choices as suggestions: its schema says the user can always give a free-form answer and
that field metadata does not constrain the response. A live probe (Copilot CLI 1.0.124, ACP) confirmed it: replying
`{ design: "do all 3 and show them to me" }` to a `oneOf` field reached the agent as
`User responded: do all 3 and show them to me`.

## Steps

1. In `apps/engine/src/copilot/types.ts`, when the answer matches no choice, put the typed text into the question's
   field instead of returning `null`: the free-text field if there is one, else the choice field, else the first field.
   A multi-select (array) field gets the text as a one-item list. Required fields left empty get the text too (booleans
   and numbers keep their current fill).
2. Keep `null` (and the decline notice) only for a form with no fields at all.
3. Update the unit test in `apps/engine/test/copilot.test.ts`: an answer outside the choices is sent, not declined.

## Done

- Free text in a choice-only Copilot question reaches the agent.
- Engine unit tests and typecheck pass.
