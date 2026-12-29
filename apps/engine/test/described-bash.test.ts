import os from 'node:os';
import { describe, expect, it } from 'vitest';
import { createBashToolDefinition } from '@earendil-works/pi-coding-agent';
import { describedBash } from '../src/pi/described-bash.js';

describe('describedBash', () => {
  it('is PI\'s bash with one more optional argument, and leaves PI\'s own schema alone', () => {
    const tool = describedBash(os.tmpdir(), createBashToolDefinition);
    const own = createBashToolDefinition(os.tmpdir());
    const schema = tool.parameters as { properties: Record<string, unknown>; required: string[] };
    expect(tool.name).toBe('bash');
    expect(tool.description).toBe(own.description);
    expect(Object.keys(schema.properties)).toEqual(['command', 'timeout', 'description']);
    expect(schema.required).toEqual(['command']);
    expect(Object.keys((own.parameters as unknown as typeof schema).properties)).toEqual(['command', 'timeout']);
  });

  it('runs the command as before', async () => {
    const tool = describedBash(os.tmpdir(), createBashToolDefinition);
    const result = await tool.execute('c1', { command: 'echo hello', description: 'Say hello' }, undefined, undefined, undefined as never);
    expect(JSON.stringify(result.content)).toContain('hello');
  });
});
