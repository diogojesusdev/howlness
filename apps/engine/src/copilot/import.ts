import fs from 'node:fs';
import path from 'node:path';
import type { BulkInstallResult, BulkItem, BulkOutcome, CopilotImportRequest } from '@howlness/protocol';
import { AssetError } from '../assets.js';
import { bulkInstallAgents, bulkInstallSkills } from '../bulk-import.js';
import { importMcpDetailed } from '../mcp.js';
import { copilotAgentDir, copilotMcpFile, copilotSkillRoot } from './resources.js';

const MAX_FILE_BYTES = 1_000_000;
const MAX_DEPTH = 6;

function isDir(file: string): boolean {
  try {
    return fs.statSync(file).isDirectory();
  } catch {
    return false;
  }
}

/** Every readable text file under a skill folder, as paths relative to it. Plugin skills are symlinks; a stat follows them. */
function skillFiles(root: string, dir = root, depth = 0): BulkItem[] {
  const out: BulkItem[] = [];
  if (depth > MAX_DEPTH) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
    const full = path.join(dir, entry.name);
    try {
      const stat = fs.statSync(full);
      if (stat.isDirectory()) out.push(...skillFiles(root, full, depth + 1));
      else if (stat.isFile() && stat.size <= MAX_FILE_BYTES) {
        const content = fs.readFileSync(full, 'utf8');
        if (!content.includes('\u0000')) out.push({ relPath: path.relative(root, full).replace(/\\/g, '/'), content });
      }
    } catch {
      // an unreadable or dangling entry is skipped
    }
  }
  return out;
}

function importSkills(overwrite: boolean | undefined): BulkOutcome[] {
  const root = copilotSkillRoot();
  if (!isDir(root)) throw new AssetError('No Copilot CLI skills folder was found on this machine.', 404);
  const outcomes: BulkOutcome[] = [];
  // One call per skill, so the bulk installer's batch limits never reject a large library.
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
    const dir = path.join(root, entry.name);
    if (!isDir(dir) || !fs.existsSync(path.join(dir, 'SKILL.md'))) continue;
    const items = skillFiles(dir).map((item) => ({ relPath: `${entry.name}/${item.relPath}`, content: item.content }));
    try {
      outcomes.push(...bulkInstallSkills({ items, overwrite }).outcomes);
    } catch (error) {
      outcomes.push({ name: entry.name, status: 'invalid', error: error instanceof Error ? error.message : String(error) });
    }
  }
  return outcomes;
}

function importAgents(overwrite: boolean | undefined): BulkOutcome[] {
  const dir = copilotAgentDir();
  if (!isDir(dir)) throw new AssetError('No Copilot CLI agents folder was found on this machine.', 404);
  const items: BulkItem[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isFile() || !/\.md$/i.test(entry.name)) continue;
    try {
      const file = path.join(dir, entry.name);
      if (fs.statSync(file).size <= MAX_FILE_BYTES) items.push({ relPath: entry.name, content: fs.readFileSync(file, 'utf8') });
    } catch {
      // skipped
    }
  }
  const outcomes: BulkOutcome[] = [];
  for (let i = 0; i < items.length; i += 100) {
    outcomes.push(...bulkInstallAgents({ items: items.slice(i, i + 100), overwrite }).outcomes);
  }
  return outcomes;
}

function importMcp(overwrite: boolean | undefined): BulkOutcome[] {
  const file = copilotMcpFile();
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    throw new AssetError('No Copilot CLI MCP configuration (mcp-config.json) was found on this machine.', 404);
  }
  return importMcpDetailed({ cwd: '', jsons: [text], target: 'user', overwrite });
}

/** Copy every skill, agent or MCP server of the local Copilot CLI into the user's howlness library. */
export function importFromCopilot(input: CopilotImportRequest): BulkInstallResult {
  const overwrite = input.overwrite === true;
  switch (input.kind) {
    case 'skills': return { dryRun: false, outcomes: importSkills(overwrite) };
    case 'agents': return { dryRun: false, outcomes: importAgents(overwrite) };
    case 'mcp': return { dryRun: false, outcomes: importMcp(overwrite) };
    default: throw new AssetError('kind must be mcp, skills or agents.');
  }
}
