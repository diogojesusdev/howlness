import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { tempDir } from './helpers/tmp.js';
import { mcpOverrideServers } from '../src/copilot/host.js';
import { copilotDisabledSubagents, setCopilotSubagentsDisabled } from '../src/copilot/resources.js';

describe('mcpOverrideServers', () => {
  it('keeps only switched-on servers their definition ships off, ready to start', () => {
    const list = `noise\n${JSON.stringify({
      mcpServers: {
        kubernetes: {
          source: 'plugin', enabled: true, disabled: true, command: 'npx', args: ['-y', 'k8s', '--root=${PLUGIN_ROOT}'],
          cwd: '${PLUGIN_ROOT}', env: { PLUGIN_ROOT: '/plugins/token-core' }, tools: '*', sourcePlugin: 'token-core',
        },
        off: { source: 'plugin', enabled: false, disabled: true, command: 'x' },
        running: { source: 'user', enabled: true, command: 'y' },
        project: { source: 'workspace', enabled: true, disabled: true, command: 'z' },
      },
    })}`;
    expect(mcpOverrideServers(list)).toEqual({
      kubernetes: {
        type: 'stdio', command: 'npx', args: ['-y', 'k8s', '--root=/plugins/token-core'], cwd: '/plugins/token-core',
        env: { PLUGIN_ROOT: '/plugins/token-core' }, tools: '*', disabled: false,
      },
    });
    expect(mcpOverrideServers('not json')).toEqual({});
  });
});

describe('Copilot agent switch', () => {
  let root: string;
  const saved = process.env.COPILOT_HOME;

  beforeEach(() => {
    root = tempDir('copilot-agents-');
    process.env.COPILOT_HOME = root;
  });

  afterEach(() => {
    if (saved === undefined) delete process.env.COPILOT_HOME;
    else process.env.COPILOT_HOME = saved;
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('writes subagents.disabledSubagents and keeps every other setting', () => {
    const file = path.join(root, 'settings.json');
    fs.writeFileSync(file, JSON.stringify({ disabledSkills: ['a'], subagents: { other: 1 } }, null, 2));
    setCopilotSubagentsDisabled(['p:one', 'Two'], true);
    expect(copilotDisabledSubagents()).toEqual(['p:one', 'Two']);
    setCopilotSubagentsDisabled(['p:one'], false);
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    expect(saved).toEqual({ disabledSkills: ['a'], subagents: { other: 1, disabledSubagents: ['Two'] } });
  });

  it('refuses to overwrite a settings file it cannot read', () => {
    fs.writeFileSync(path.join(root, 'settings.json'), '{ broken');
    expect(() => setCopilotSubagentsDisabled(['x'], true)).toThrow();
    expect(fs.readFileSync(path.join(root, 'settings.json'), 'utf8')).toBe('{ broken');
  });
});
