import { describe, expect, it } from 'vitest';
import { midTaskId, midTaskPrompt } from '../src/mid-task.js';

describe('mid-task messages', () => {
  it('carries its queue id and the words of the user', () => {
    const prompt = midTaskPrompt('qm_ab-1', 'when you are done, land it', true);
    expect(midTaskId(prompt)).toBe('qm_ab-1');
    expect(prompt.endsWith('\n\nwhen you are done, land it')).toBe(true);
    expect(prompt).toContain('todo_write');
  });

  it('does not name a plan tool the agent lacks, nor read an id out of ordinary text', () => {
    expect(midTaskPrompt('qm_1', 'x', false)).not.toContain('todo_write');
    expect(midTaskId('about <mid_task_message id="qm_1">')).toBeNull();
  });
});
