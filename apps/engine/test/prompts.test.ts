import { describe, expect, it } from 'vitest';
import { BUILTIN_PRESETS, INSTRUCTIONS_ARE_BINDING } from '../src/config.js';
import { COPILOT_PLAN_NOTE, COPILOT_TOOL_NOTE, copilotToolNames, nextStepsGuidance, nextStepsRetry, OUTPUT_GUIDANCE, PLAN_GUIDANCE, PROGRESS_NOTES, contextHeader, harnessBlock, harnessSections, LEAD_DELEGATION_GUIDANCE, LEAD_WORKING_PRINCIPLES, NEXT_STEPS_GUIDANCE, SOLO_GUIDANCE, WORKING_PRINCIPLES } from '../src/prompts.js';

describe('binding repo instructions', () => {
  const count = (text: string) => text.split(INSTRUCTIONS_ARE_BINDING).length - 1;

  it('is in the final prompt of every built-in preset, exactly once, on both backends', () => {
    for (const preset of BUILTIN_PRESETS) {
      for (const backend of ['pi', 'copilot'] as const) {
        const text = harnessSections({ backend, presetPrompt: preset.systemPromptAppend }).join('\n');
        expect(count(text), `${preset.id} on ${backend}`).toBe(1);
      }
    }
  });

  it('is added by the engine to a custom preset, and to a session with no preset text', () => {
    expect(count(harnessSections({ backend: 'pi', presetPrompt: 'You write haiku.' }).join('\n'))).toBe(1);
    expect(count(harnessSections({ backend: 'copilot' }).join('\n'))).toBe(1);
  });

  it('puts the rule in the Developer, Code reviewer and Explorer presets themselves', () => {
    for (const id of ['developer', 'code-reviewer', 'explorer']) {
      expect(BUILTIN_PRESETS.find((preset) => preset.id === id)?.systemPromptAppend, id).toContain(INSTRUCTIONS_ARE_BINDING);
    }
    expect(BUILTIN_PRESETS.find((preset) => preset.id === 'developer')?.systemPromptAppend).toContain('Sessions run in parallel');
  });

  it('tells default and developer sessions to pass the user\'s words verbatim, attributed and with unseen files named', () => {
    for (const id of ['default', 'developer']) {
      const prompt = BUILTIN_PRESETS.find((preset) => preset.id === id)?.systemPromptAppend ?? '';
      for (const phrase of ['task', 'start_session', 'message_session', 'verbatim', 'attributed', 'never just a paraphrase', 'attachments']) {
        expect(prompt, `${id}: ${phrase}`).toContain(phrase);
      }
      expect(prompt).toContain('The user asked, verbatim: "…"');
      expect(prompt).toContain('cannot see');
    }
  });
});

describe('harnessSections', () => {
  it('puts the plan guidance up front, and points Copilot away from its own sql todos table', () => {
    const pi = harnessSections({ backend: 'pi', plan: true });
    const copilot = harnessSections({ backend: 'copilot', plan: true });
    for (const [sections, name] of [[pi, (text: string) => text], [copilot, copilotToolNames]] as const) {
      const text = sections.join('\n');
      expect(text.indexOf(name(PLAN_GUIDANCE))).toBeGreaterThan(-1);
      expect(text.indexOf(name(PLAN_GUIDANCE))).toBeLessThan(text.indexOf(name(OUTPUT_GUIDANCE)));
    }
    expect(copilot.join('\n')).toContain(copilotToolNames(COPILOT_PLAN_NOTE));
    expect(pi.join('\n')).not.toContain(COPILOT_PLAN_NOTE);
    expect(PLAN_GUIDANCE).toContain('set_goal');
    expect(PLAN_GUIDANCE).toContain('todo_tick');
  });

  it('gives both backends the working principles first, then the preset', () => {
    for (const backend of ['pi', 'copilot'] as const) {
      const sections = harnessSections({ backend, presetPrompt: ' Do the thing. ' });
      expect(sections[0]).toBe(WORKING_PRINCIPLES);
      expect(sections[1]).toBe('Do the thing.');
    }
  });

  it('tells a regular session on either backend to own the request and hand off bounded subtasks, and leaves the lead sessions out', () => {
    for (const backend of ['pi', 'copilot'] as const) {
      const regular = harnessSections({ backend, solo: true }).join('\n');
      expect(regular).toContain(backend === 'pi' ? SOLO_GUIDANCE : copilotToolNames(SOLO_GUIDANCE));
      expect(regular).toContain('do the main work in this session');
      expect(regular).toContain('bounded, independent subtask');
      expect(regular).toContain('The whole request goes to a new session only when the user asks');
      expect(regular).not.toContain('Default to a single thread');
      expect(regular).not.toContain(LEAD_DELEGATION_GUIDANCE);
      expect(harnessSections({ backend, lead: true }).join('\n')).not.toContain(SOLO_GUIDANCE);
      expect(harnessSections({ backend }).join('\n')).not.toContain(SOLO_GUIDANCE);
    }
  });

  it('gives a lead session on either backend the delegate-early rule, with triggers, and no solo rule', () => {
    for (const backend of ['pi', 'copilot'] as const) {
      const lead = harnessSections({ backend, lead: true }).join('\n');
      expect(lead).toContain(backend === 'pi' ? LEAD_DELEGATION_GUIDANCE : copilotToolNames(LEAD_DELEGATION_GUIDANCE));
      for (const phrase of ['Delegate early', 'long build, check or review', 'compatible running or idle session', 'Wait inside the turn only when', 'quick lookup', 'user\'s yes', 'Small, self-contained work in your own folder goes to a sub-agent with task', 'same turn', 'no new row in the rail']) expect(lead, phrase).toContain(phrase);
      expect(lead).not.toContain(SOLO_GUIDANCE);
      expect(lead).not.toContain('Default to a single thread');
    }
    const copilot = harnessSections({ backend: 'copilot', lead: true }).join('\n');
    expect(copilot).toContain('An OpenSpec stage is never a task or a howlness-start_session');
    expect(copilot).toContain('openspec_run_stage');
  });

  it('gives a lead session working principles that delegate the change, and keeps the rest of them', () => {
    for (const backend of ['pi', 'copilot'] as const) {
      const lead = harnessSections({ backend, lead: true });
      const regular = harnessSections({ backend });
      expect(lead[0]).toBe(LEAD_WORKING_PRINCIPLES);
      expect(regular[0]).toBe(WORKING_PRINCIPLES);
      expect(lead[0]).not.toBe(regular[0]);
      expect(lead[0]).toContain('Delegate the change, do not make it');
      expect(lead[0]).toContain('Start the session or send the message now');
      expect(lead[0]).not.toContain('Make the smallest correct change');
      expect(lead[0]).not.toContain('I\'ll run the tests');
      expect(regular[0]).toContain('Make the smallest correct change');
      expect(regular[0]).not.toContain('Delegate the change');
    }
    // Everything else a lead is told is shared, in particular checking a fact before stating it.
    const strip = (text: string) => text.split('\n').filter((line) => !line.startsWith('- Make the smallest') && !line.startsWith('- Delegate the change') && !line.startsWith('- Act, do not announce'));
    expect(strip(LEAD_WORKING_PRINCIPLES)).toEqual(strip(WORKING_PRINCIPLES));
    expect(LEAD_WORKING_PRINCIPLES).toContain('Investigate before you assert');
  });

  it('keeps PI-only tool guidance away from Copilot', () => {
    const pi = harnessSections({ backend: 'pi', emoji: true, ui: true, notes: true, artifacts: true }).join('\n');
    const copilot = harnessSections({ backend: 'copilot', emoji: true, ui: true, notes: true, artifacts: true }).join('\n');
    for (const tool of ['ask_user', 'set_goal', 'ui_open', 'read_my_notes', 'set_session_emoji', 'suggest_next_steps']) {
      expect(pi).toContain(tool);
    }
    for (const tool of ['ask_user', 'set_goal', 'suggest_next_steps']) expect(copilot).not.toContain(tool);
    // The browser tools reach Copilot over the MCP bridge, so its prompt names them when the session has them.
    expect(copilot).toContain('ui_open');
    expect(harnessSections({ backend: 'copilot', emoji: true }).join('\n')).not.toContain('ui_open');
    expect(copilot).toContain('howl-code');
  });

  it('tells agents that hovering a file link shows its lines and when to use the file snippet block', () => {
    const text = harnessSections({ backend: 'pi', emoji: true, ui: true, notes: true, artifacts: true }).join('\n');
    expect(text).toContain('Hovering a file card or a howlness:file link shows the lines');
    expect(text).toContain('shows them right away');
  });

  it('tells both backends to keep replies concise and readable and to use the rich blocks', () => {
    for (const backend of ['pi', 'copilot'] as const) {
      const text = harnessSections({ backend }).join('\n');
      expect(text).toContain('human readable');
      expect(text).toContain('concise');
      expect(text).toContain('howl-tasks for a checklist');
    }
  });

  it('tells both backends to write plainly, fold the technical details and never fold a failure or a choice', () => {
    for (const backend of ['pi', 'copilot'] as const) {
      const text = harnessSections({ backend }).join('\n');
      expect(text).toContain('comes back to this one cold');
      expect(text).toContain('titled "Technical details"');
      expect(text).toContain('Never hide those last two in the details');
      expect(text).toContain('the main result is untested');
      expect(text).toContain('without knowing the code');
      // The older rules that pulled every check and citation into the reply.
      expect(text).not.toContain('Say what you checked');
      expect(text).not.toContain('Report what you verified');
    }
  });

  it('tells both backends that the last message must stand alone', () => {
    for (const backend of ['pi', 'copilot'] as const) {
      const text = harnessSections({ backend }).join('\n');
      expect(text).toContain('complete and stand alone');
      expect(text).toContain('restate the whole answer');
    }
  });

  it('tells both backends to act instead of announce and to recover from tool failures', () => {
    for (const backend of ['pi', 'copilot'] as const) {
      const text = harnessSections({ backend }).join('\n');
      expect(text).toContain('Act, do not announce');
      expect(text).toContain('read the error');
      expect(text).toContain('Batch independent tool calls');
    }
  });

  it('tells both backends that a request means do it, a question means answer it, and keeps the ask-first guard', () => {
    for (const backend of ['pi', 'copilot'] as const) {
      const text = harnessSections({ backend }).join('\n');
      expect(text).toContain('A request, or a reported problem, means do it; a question means answer it');
      expect(text).toContain('do the reversible part first');
      expect(text).toContain('destructive, irreversible, shared (Jira or GitHub writes) or truly ambiguous');
      expect(text).not.toContain('take it literally');
    }
  });

  it('tells both backends to draw a diagram in a fenced mermaid block', () => {
    for (const backend of ['pi', 'copilot'] as const) {
      const text = harnessSections({ backend }).join('\n');
      expect(text).toContain('```mermaid');
      expect(text).toContain('not a howl- block');
      expect(text).toContain('zoom and pan');
    }
  });

  it('gives Copilot the guidance of the howlness tools its MCP endpoint serves', () => {
    const copilot = harnessSections({ backend: 'copilot', emoji: true, notes: true, plan: true, nextSteps: true }).join('\n');
    for (const tool of ['set_goal', 'todo_write', 'suggest_next_steps', 'read_my_notes', 'set_session_emoji']) expect(copilot).toContain(tool);
    expect(copilot).not.toContain('ask_user tool');
  });

  it('never names a tool the preset does not have', () => {
    const text = harnessSections({ backend: 'pi', ask: false, plan: false, nextSteps: false }).join('\n');
    for (const tool of ['ask_user', 'set_goal', 'todo_write', 'suggest_next_steps']) expect(text).not.toContain(tool);
  });

  it('tells both backends to prefer artifacts for visual and report deliverables when they can publish', () => {
    for (const backend of ['pi', 'copilot'] as const) {
      const text = harnessSections({ backend, artifacts: true }).join('\n');
      expect(text).toContain('publish_artifact');
      expect(text).toMatch(/never land in the repo/);
      expect(harnessSections({ backend }).join('\n')).not.toContain('publish_artifact');
    }
  });

  it('asks both backends to rename a session whose name no longer fits, when they can', () => {
    for (const backend of ['pi', 'copilot'] as const) {
      const text = harnessSections({ backend, rename: true }).join('\n');
      expect(text).toContain('rename_session');
      expect(text).toContain('no session_id');
      expect(harnessSections({ backend }).join('\n')).not.toContain('rename_session');
    }
  });

  it('puts feature contributions last', () => {
    const sections = harnessSections({ backend: 'copilot', contributed: ['extra'] });
    expect(sections.at(-1)).toBe('extra');
  });
});

describe('harnessBlock', () => {
  it('wraps the sections in a tagged block and says they are not the user\'s words', () => {
    const block = harnessBlock(['a', 'b']);
    expect(block.startsWith('<harness_instructions>\na\n\nb\n</harness_instructions>')).toBe(true);
    expect(block).toContain('not from the user');
  });
});

describe('contextHeader', () => {
  it('is empty without a branch', () => {
    expect(contextHeader(null)).toBe('');
    expect(contextHeader({ branch: null, changed: 0 })).toBe('');
  });

  it('states branch and dirtiness', () => {
    expect(contextHeader({ branch: 'main', changed: 0 })).toBe('<session_context>branch main; clean tree</session_context>');
    expect(contextHeader({ branch: 'x', changed: 1, worktree: '/w' }))
      .toBe('<session_context>branch x; 1 uncommitted file; worktree /w</session_context>');
  });
});

describe('next steps guidance', () => {
  it('limits the buttons to real choices and keeps the full answer', () => {
    expect(NEXT_STEPS_GUIDANCE).toMatch(/question you ask them/);
    expect(NEXT_STEPS_GUIDANCE).toMatch(/never leave a button for something they already requested/);
    expect(NEXT_STEPS_GUIDANCE).toMatch(/only for a step they did not ask for/);
    expect(NEXT_STEPS_GUIDANCE).not.toMatch(/you only mention/);
    expect(NEXT_STEPS_GUIDANCE).toMatch(/carry out the next step yourself/);
    expect(NEXT_STEPS_GUIDANCE).toMatch(/question included/);
    expect(NEXT_STEPS_GUIDANCE).not.toMatch(/together with a question/);
    expect(NEXT_STEPS_GUIDANCE).toMatch(/Write the answer after the call/);
    expect(NEXT_STEPS_GUIDANCE).toMatch(/a short note before the call is not the answer/);
  });

  it('reaches the final prompt of a PI session', () => {
    expect(harnessSections({ backend: 'pi', presetPrompt: 'x' }).join('\n')).toContain(NEXT_STEPS_GUIDANCE);
  });

  it('names the tool as the Copilot CLI lists it, and tells it to search when it is not loaded', () => {
    const copilot = nextStepsGuidance('copilot');
    expect(copilot).toContain('call howlness-suggest_next_steps');
    expect(copilot).not.toMatch(/(?<![-\w])suggest_next_steps/);
    expect(copilot).toContain(COPILOT_TOOL_NOTE);
    const retry = nextStepsRetry('copilot');
    expect(retry).toContain('Make a real howlness-suggest_next_steps tool call');
    expect(retry).toContain('tool search');
    expect(retry.endsWith('</required_next_steps>')).toBe(true);
    expect(nextStepsGuidance('pi')).toBe(NEXT_STEPS_GUIDANCE);
    const sections = harnessSections({ backend: 'copilot', nextSteps: true, plan: true }).join('\n');
    expect(sections).toContain('call howlness-set_goal');
    expect(sections).not.toMatch(/(?<![-\w])(suggest_next_steps|set_goal|todo_write|todo_tick)\b(?!\s*\))/);
    expect(copilotToolNames('howlness-set_goal and set_goal')).toBe('howlness-set_goal and howlness-set_goal');
  });
});

describe('progress notes', () => {
  it('asks every kind of session for them, on both backends', () => {
    for (const backend of ['pi', 'copilot'] as const) for (const lead of [false, true]) expect(harnessSections({ backend, lead })).toContain(PROGRESS_NOTES);
  });
});
