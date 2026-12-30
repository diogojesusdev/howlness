import { describe, expect, it } from 'vitest';
import { pluginOf, resourceOrigin, usageDestination } from './resourceOrigin';

describe('resourceOrigin', () => {
  it('finds the plugin of a file inside an installed Copilot plugin, on either separator', () => {
    expect(pluginOf('C:\\Users\\me\\.copilot\\installed-plugins\\market\\token-core\\agents\\reviewer.agent.md')).toBe('Plugin · token-core');
    expect(pluginOf('/home/me/.copilot/installed-plugins/market/token-core/skills/scan/SKILL.md')).toBe('Plugin · token-core');
    expect(pluginOf('C:\\Users\\me\\.copilot\\agents\\mine.agent.md')).toBeNull();
    expect(pluginOf(null)).toBeNull();
  });

  it('labels the source of skills and personas the way Configure does', () => {
    expect(resourceOrigin({ kind: 'skill', origin: 'builtin' })).toBe('Howlness');
    expect(resourceOrigin({ kind: 'skill', origin: 'user', source: 'Your library' })).toBe('Your library');
    expect(resourceOrigin({ kind: 'skill', origin: 'user', source: '~/.agents/skills' })).toBe('~/.agents/skills');
    expect(resourceOrigin({ kind: 'skill', origin: 'project', source: '.github/skills' })).toBe('.github/skills');
    expect(resourceOrigin({ kind: 'agent', origin: 'project' })).toBe('.github/agents');
    expect(resourceOrigin({ kind: 'agent', origin: 'copilot', path: '~/.copilot/agents/mine.agent.md' })).toBe('Copilot');
    expect(resourceOrigin({
      kind: 'agent',
      origin: 'copilot',
      path: 'C:\\Users\\me\\.copilot\\installed-plugins\\market\\token-core\\agents\\reviewer.agent.md',
    })).toBe('Copilot plugin · token-core');
  });

  it('labels MCP servers and CLI tools, and stays quiet when nothing knows the resource', () => {
    expect(resourceOrigin({ kind: 'mcp', origin: 'builtin', preset: 'jira' })).toBe('Howlness');
    expect(resourceOrigin({ kind: 'mcp', origin: 'user', source: 'C:\\Users\\me\\.howlness\\customize\\mcp.json' })).toBe('Your library');
    expect(resourceOrigin({ kind: 'mcp', origin: 'project', source: '.mcp.json' })).toBe('Workspace');
    expect(resourceOrigin({ kind: 'mcp', origin: 'copilot', group: 'Plugin · token-core' })).toBe('Copilot plugin · token-core');
    expect(resourceOrigin({ kind: 'mcp', origin: 'plugin', source: 'C:\\Users\\me\\.copilot\\installed-plugins\\market\\token-core\\.mcp.json' })).toBe('Copilot plugin · token-core');
    expect(resourceOrigin({ kind: 'mcp', origin: 'plugin', group: 'Plugin · token-core' })).toBe('Copilot plugin · token-core');
    expect(resourceOrigin({ kind: 'mcp', origin: 'plugin' })).toBe('Copilot plugin');
    expect(resourceOrigin({ kind: 'mcp', origin: 'copilot', group: 'Personal (~/.copilot)' })).toBe('Copilot');
    expect(resourceOrigin({ kind: 'cli', origin: 'builtin' })).toBe('Howlness');
    expect(resourceOrigin({ kind: 'cli' })).toBeNull();
    expect(resourceOrigin({ kind: 'skill', origin: null })).toBeNull();
  });
});

describe('usageDestination', () => {
  it('maps each usage kind to its Customize tab and entry', () => {
    expect(usageDestination('skill', 'howlness-ui')).toEqual({ section: 'skills', name: 'howlness-ui' });
    expect(usageDestination('mcp', 'jira')).toEqual({ section: 'mcp', name: 'jira' });
    expect(usageDestination('cli', 'kubectl')).toEqual({ section: 'cli', name: 'kubectl' });
    expect(usageDestination('cli', 'Git')).toEqual({ section: 'cli', name: 'git' });
  });

  it('has no destination for an unknown CLI tool or an empty name', () => {
    expect(usageDestination('cli', 'rm')).toBeNull();
    expect(usageDestination('cli', '')).toBeNull();
    expect(usageDestination('skill', '   ')).toBeNull();
  });
});
