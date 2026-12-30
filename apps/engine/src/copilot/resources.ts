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

/** The folders of installed Copilot plugins (`installed-plugins/<marketplace>/<plugin>`), one per plugin. */
export function copilotPluginRoots(): Array<{ plugin: string; dir: string }> {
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
      }).sort();
    } catch {
      return [];
    }
  };
  for (const market of subdirs(root)) {
    for (const plugin of subdirs(path.join(root, market))) out.push({ plugin, dir: path.join(root, market, plugin) });
  }
  return out;
}

/** The agent folders of installed Copilot plugins (`installed-plugins/<marketplace>/<plugin>/agents`), one per plugin. */
export function copilotPluginAgentDirs(): Array<{ plugin: string; dir: string }> {
  return copilotPluginRoots().map(({ plugin, dir }) => ({ plugin, dir: path.join(dir, 'agents') }));
}

export function copilotMcpFile(): string {
  return path.join(copilotHome(), 'mcp-config.json');
}

/** The CLI's own settings: `disabledSkills`, `disabledMcpServers` and `subagents.disabledSubagents` live here. */
export function copilotSettingsFile(): string {
  return path.join(copilotHome(), 'settings.json');
}

function readCopilotSettings(): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(copilotSettingsFile(), 'utf8')) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

/** The agents the Copilot CLI keeps from delegation (`subagents.disabledSubagents`), by the name the CLI shows. */
export function copilotDisabledSubagents(): string[] {
  const subagents = readCopilotSettings()?.subagents as Record<string, unknown> | undefined;
  const list = subagents && typeof subagents === 'object' ? subagents.disabledSubagents : undefined;
  return Array.isArray(list) ? list.filter((entry): entry is string => typeof entry === 'string' && entry.length > 0) : [];
}

/**
 * Add or remove agents in the CLI's `subagents.disabledSubagents`. `copilot config` refuses this key, so the file is
 * edited in place: every other setting is kept, and the new file replaces the old one in a single rename. Returns the
 * names that changed; throws when the settings cannot be read as JSON, rather than overwriting what it cannot parse.
 */
export function setCopilotSubagentsDisabled(names: string[], disabled: boolean): string[] {
  const file = copilotSettingsFile();
  let settings: Record<string, unknown> = {};
  if (fs.existsSync(file)) {
    const read = readCopilotSettings();
    if (!read) throw new Error(`Could not read ${file} as JSON; left it unchanged.`);
    settings = read;
  }
  const subagents = settings.subagents && typeof settings.subagents === 'object' && !Array.isArray(settings.subagents)
    ? { ...(settings.subagents as Record<string, unknown>) }
    : {};
  const current = new Set(Array.isArray(subagents.disabledSubagents) ? subagents.disabledSubagents.filter((entry): entry is string => typeof entry === 'string') : []);
  const changed = names.filter((name) => (disabled ? !current.has(name) && Boolean(current.add(name)) : current.delete(name)));
  if (changed.length === 0) return [];
  if (current.size) subagents.disabledSubagents = [...current];
  else delete subagents.disabledSubagents;
  settings.subagents = subagents;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.howlness-${process.pid}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(settings, null, 2)}\n`);
  try {
    fs.renameSync(temp, file);
  } catch {
    // Windows refuses a rename over a file another process holds open; write it in place instead.
    fs.rmSync(temp, { force: true });
    fs.writeFileSync(file, `${JSON.stringify(settings, null, 2)}\n`);
  }
  return changed;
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
