import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { CopilotResourceStatus } from '@howlness/protocol';

/** The CLI's data folder (`COPILOT_HOME`, or ~/.copilot). */
export function copilotHome(): string {
  return process.env.COPILOT_HOME?.trim() || path.join(os.homedir(), '.copilot');
}

export function copilotSkillRoot(): string {
  return path.join(copilotHome(), 'skills');
}

export function copilotAgentDir(): string {
  return path.join(copilotHome(), 'agents');
}

/** The agent folders of installed Copilot plugins (`installed-plugins/<marketplace>/<plugin>/agents`), one per plugin. */
export function copilotPluginAgentDirs(): Array<{ plugin: string; dir: string }> {
  const root = path.join(copilotHome(), 'installed-plugins');
  const out: Array<{ plugin: string; dir: string }> = [];
  const subdirs = (dir: string): string[] => {
    try {
      // A plugin is linked in as a directory symlink or junction; stat follows it, a Dirent does not.
      return fs.readdirSync(dir).filter((name) => {
        try {
          return fs.statSync(path.join(dir, name)).isDirectory();
        } catch {
          return false;
        }
      });
    } catch {
      return [];
    }
  };
  for (const market of subdirs(root)) {
    for (const plugin of subdirs(path.join(root, market))) out.push({ plugin, dir: path.join(root, market, plugin, 'agents') });
  }
  return out;
}

export function copilotMcpFile(): string {
  return path.join(copilotHome(), 'mcp-config.json');
}

/** The CLI's own settings: `disabledSkills` and `disabledMcpServers` live here. Read only. */
export function copilotSettingsFile(): string {
  return path.join(copilotHome(), 'settings.json');
}

/** True for a skill folder entry we should look into (not a hidden or tooling folder). */
function isSkillDir(dir: string, entry: fs.Dirent): boolean {
  if (entry.name.startsWith('.') || entry.name === 'node_modules') return false;
  // Plugins are linked in as directory symlinks; a stat follows them.
  try {
    return fs.statSync(path.join(dir, entry.name)).isDirectory();
  } catch {
    return false;
  }
}

function countSkills(): number {
  const root = copilotSkillRoot();
  try {
    return fs.readdirSync(root, { withFileTypes: true })
      .filter((entry) => isSkillDir(root, entry) && fs.existsSync(path.join(root, entry.name, 'SKILL.md')))
      .length;
  } catch {
    return 0;
  }
}

function countAgents(): number {
  try {
    return fs.readdirSync(copilotAgentDir(), { withFileTypes: true })
      .filter((entry) => entry.isFile() && /\.(agent\.)?md$/i.test(entry.name))
      .length;
  } catch {
    return 0;
  }
}

function countMcp(): number {
  try {
    const parsed = JSON.parse(fs.readFileSync(copilotMcpFile(), 'utf8')) as { mcpServers?: unknown };
    const servers = parsed.mcpServers;
    return servers && typeof servers === 'object' && !Array.isArray(servers) ? Object.keys(servers).length : 0;
  } catch {
    return 0;
  }
}

/** A cheap summary for the Configure tab: is the CLI's folder there, and what is in it. */
export function copilotResourceStatus(): CopilotResourceStatus {
  const home = copilotHome();
  let found = false;
  try {
    found = fs.statSync(home).isDirectory();
  } catch {
    found = false;
  }
  if (!found) return { found: false, home, skills: 0, agents: 0, mcp: 0 };
  return { found: true, home, skills: countSkills(), agents: countAgents(), mcp: countMcp() };
}

/** Names the Copilot CLI itself has switched off, read once to seed howlness's own state. */
export function copilotDisabledNames(): { skills: string[]; mcp: string[] } | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(copilotSettingsFile(), 'utf8')) as Record<string, unknown>;
    const names = (value: unknown): string[] => Array.isArray(value)
      ? value.filter((entry): entry is string => typeof entry === 'string' && entry.length > 0)
      : [];
    return { skills: names(parsed.disabledSkills), mcp: names(parsed.disabledMcpServers) };
  } catch {
    return null;
  }
}
