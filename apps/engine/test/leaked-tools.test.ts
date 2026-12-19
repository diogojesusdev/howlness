import { describe, expect, it } from 'vitest';
import { findLeakedToolCalls, leakedNextSteps, stripLeakedToolCalls } from '@howlness/protocol';
import { normalizeNextSteps } from '../src/next-steps.js';

// The reply a model wrote in place of a suggest_next_steps call (stray quote in the opening tag included).
const LEAKED = `Assumption I'm making: you're asking what's left to build.

<suggest_next_steps">
<steps>
<button label="Create the DESK-201 change" hint="Creates the change and its Change Master." action="send_prompt" prompt="Create a new change for DESK-201." />
<button label="Explain the workflow steps first" hint="I read README §5." action="send_prompt" prompt="Walk me through the stages." />
</steps>
</suggest_next_steps>`;

describe('leaked tool calls', () => {
  it('finds a suggest_next_steps block written as text and turns it into the buttons it meant', () => {
    const calls = findLeakedToolCalls(LEAKED);
    expect(calls.map((call) => call.name)).toEqual(['suggest_next_steps']);
    const { steps, errors } = normalizeNextSteps(leakedNextSteps(calls[0]));
    expect(errors).toEqual([]);
    expect(steps.map((step) => step.label)).toEqual(['Create the DESK-201 change', 'Explain the workflow steps first']);
    expect(steps[0].action).toEqual({ kind: 'send_prompt', prompt: 'Create a new change for DESK-201.' });
    expect(steps[0].hint).toBe('Creates the change and its Change Master.');
  });

  it('hides the block from the answer and keeps the prose', () => {
    expect(stripLeakedToolCalls(LEAKED)).toBe("Assumption I'm making: you're asking what's left to build.");
  });

  it('reads a JSON body too', () => {
    const [call] = findLeakedToolCalls('Done.\n<suggest_next_steps>{"steps":[{"label":"Run tests","action":{"kind":"send_prompt","prompt":"Run the tests"}}]}</suggest_next_steps>');
    expect(normalizeNextSteps(leakedNextSteps(call)).steps.map((step) => step.label)).toEqual(['Run tests']);
  });

  it('takes an unclosed block to the end of the text, as a streaming reply has it', () => {
    expect(stripLeakedToolCalls('Here.\n<set_goal objective="x">\nstill')).toBe('Here.');
  });

  it('leaves code, inline code, other tags and unknown names alone', () => {
    const text = 'Call `<suggest_next_steps>` like this:\n```xml\n<suggest_next_steps></suggest_next_steps>\n```\n<div>x</div> <suggest_next_stepsX/>';
    expect(findLeakedToolCalls(text)).toEqual([]);
    expect(stripLeakedToolCalls(text)).toBe(text);
  });

  it('finds other howlness tools, self-closing included', () => {
    expect(findLeakedToolCalls('a <set_goal objective="x"/> b <ask_user>q</ask_user>').map((call) => call.name)).toEqual(['set_goal', 'ask_user']);
    expect(stripLeakedToolCalls('a <set_goal objective="x"/> b')).toBe('a  b');
  });
});
