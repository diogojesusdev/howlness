import fs from 'node:fs';
import path from 'node:path';
import type { CopilotCliResource, TrackedFileContent } from '@howlness/protocol';
import { AssetError } from '../assets.js';
import { fileEditState, restoreTrackedFile, revertTrackedFile, writeTrackedFile } from '../resource-edits.js';
import { copilotHome } from './resources.js';

/**
 * Copilot files the editor opens by path: a skill the Copilot CLI lists (personal or from a plugin) that howlness does
 * not read itself. Only `SKILL.md` and `.agent.md` files are served; those under the Copilot home can be written, the
 * CLI's own built-in skills (inside its package) are shown read-only.
 */
function resolveFile(raw: string): { file: string; readOnly: boolean } {
  if (!raw.trim()) throw new AssetError('A file path is required.');
  let file = path.resolve(raw);
  try {
    if (fs.statSync(file).isDirectory()) file = path.join(file, 'SKILL.md');
  } catch {
    throw new AssetError('That file does not exist.', 404);
  }
  if (!/(^|[\\/])SKILL\.md$/i.test(file) && !/\.agent\.md$/i.test(file)) throw new AssetError('Only skill and persona (.agent.md) files can be opened.');
  const home = path.resolve(copilotHome());
  const inside = file.toLowerCase().startsWith(`${home.toLowerCase()}${path.sep}`);
  return { file, readOnly: !inside };
}

export function readCopilotFile(raw: string): TrackedFileContent {
  const { file, readOnly } = resolveFile(raw);
  let content = '';
  try {
    content = fs.readFileSync(file, 'utf8');
  } catch {
    throw new AssetError('That file does not exist.', 404);
  }
  const edit = readOnly ? undefined : fileEditState(file);
  if (edit) content = fs.readFileSync(file, 'utf8');
  return { path: file, content, readOnly, ...(edit ? { edit } : {}) };
}

export function saveCopilotFile(raw: string, content: string): TrackedFileContent {
  const { file, readOnly } = resolveFile(raw);
  if (readOnly) throw new AssetError('Copilot built-in files cannot be changed.', 403);
  writeTrackedFile(file, content.endsWith('\n') ? content : `${content}\n`);
  return readCopilotFile(file);
}

export function revertCopilotFile(raw: string): TrackedFileContent {
  const { file, readOnly } = resolveFile(raw);
  if (readOnly || !revertTrackedFile(file)) throw new AssetError('That file has no edit to revert.', 404);
  return readCopilotFile(file);
}

export function restoreCopilotFile(raw: string): TrackedFileContent {
  const { file, readOnly } = resolveFile(raw);
  if (readOnly || !restoreTrackedFile(file)) throw new AssetError('That file has no edit to restore.', 404);
  return readCopilotFile(file);
}

/** The CLI's skill rows with the edit state of their `SKILL.md`. */
export function withEditState(rows: CopilotCliResource[]): CopilotCliResource[] {
  return rows.map((row) => {
    if (!row.detail) return row;
    const edit = fileEditState(path.join(row.detail, 'SKILL.md'));
    return edit ? { ...row, edit } : row;
  });
}
