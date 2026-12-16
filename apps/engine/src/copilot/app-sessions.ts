import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import YAML from 'yaml';
import type { CopilotAppFolder, CopilotAppSession, TimelineItem } from '@howlness/protocol';
import { copilotHome } from './resources.js';
import { failedResultText } from '../tool-failure.js';

/**
 * The GitHub Copilot desktop app keeps its sessions in the same `session-state` folders as the CLI. Which
 * sessions sit under which folder of its sidebar is in `sidebar-sessions-state/*.json` (`{ cwd, sessionIds }`).
 * Nothing here writes to a source session: importing copies it.
 */

const MAX_COPY_BYTES = 200 * 1024 * 1024;
const MAX_RESULT_CHARS = 8000;
const COPIED_FILES = ['events.jsonl', 'workspace.yaml', 'plan.md'];
const SESSION_ID = /^[\w-]{8,80}$/;

const sidebarDir = () => path.join(copilotHome(), 'sidebar-sessions-state');
const stateDir = (id: string) => path.join(copilotHome(), 'session-state', id);

function appBinaries(): string[] {
  const home = os.homedir();
  if (process.platform === 'win32') {
    const local = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    return [path.join(local, 'Programs', 'GitHub Copilot', 'github.exe')];
  }
  if (process.platform === 'darwin') {
    return ['/Applications/GitHub Copilot.app', path.join(home, 'Applications', 'GitHub Copilot.app')];
  }
  return [];
}

function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch {
    return null;
  }
}

interface SidebarState {
  cwd?: unknown;
  sessionIds?: unknown;
}

function sidebarFolders(): Array<{ cwd: string; sessionIds: string[] }> {
  let files: string[] = [];
  try {
    files = fs.readdirSync(sidebarDir()).filter((name) => name.endsWith('.json'));
  } catch {
    return [];
  }
  const merged = new Map<string, { cwd: string; ids: Set<string> }>();
  for (const name of files) {
    const state = readJson<SidebarState>(path.join(sidebarDir(), name));
    if (!state || typeof state.cwd !== 'string' || !Array.isArray(state.sessionIds)) continue;
    const cwd = cleanPath(state.cwd);
    const key = process.platform === 'win32' ? cwd.toLowerCase() : cwd;
    const entry = merged.get(key) ?? { cwd, ids: new Set<string>() };
    for (const id of state.sessionIds) if (typeof id === 'string' && SESSION_ID.test(id)) entry.ids.add(id);
    merged.set(key, entry);
  }
  return [...merged.values()].map((entry) => ({ cwd: entry.cwd, sessionIds: [...entry.ids] }));
}

/** Copilot writes some paths as `\\?\C:\...`. */
export function cleanPath(value: string): string {
  return value.replace(/^\\\\\?\\/, '').replace(/[\\/]+$/, '');
}

/** True when the desktop app is installed, or has left its sidebar state here (the CLI alone never does). */
export function copilotAppInstalled(): boolean {
  if (appBinaries().some((file) => fs.existsSync(file))) return true;
  return sidebarFolders().some((folder) => folder.sessionIds.length > 0);
}

interface Workspace {
  id?: string;
  name?: string;
  client_name?: string;
  created_at?: string;
  updated_at?: string;
}

function readWorkspace(id: string): Workspace | null {
  try {
    const parsed = YAML.parse(fs.readFileSync(path.join(stateDir(id), 'workspace.yaml'), 'utf8'));
    return parsed && typeof parsed === 'object' ? (parsed as Workspace) : null;
  } catch {
    return null;
  }
}

const str = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null);

/** Folders in the Copilot app's sidebar with their sessions, newest first. Sessions howlness made itself are left out. */
export function listAppFolders(imported: ReadonlySet<string>): CopilotAppFolder[] {
  const folders: CopilotAppFolder[] = [];
  for (const folder of sidebarFolders()) {
    const sessions: CopilotAppSession[] = [];
    for (const id of folder.sessionIds) {
      const workspace = readWorkspace(id);
      if (!workspace || workspace.client_name === 'howlness') continue;
      if (!fs.existsSync(path.join(stateDir(id), 'events.jsonl'))) continue;
      sessions.push({
        id,
        title: titleOf(str(workspace.name)) ?? 'New session',
        createdAt: str(workspace.created_at),
        updatedAt: str(workspace.updated_at),
        imported: imported.has(id),
      });
    }
    if (sessions.length === 0) continue;
    sessions.sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''));
    let exists = false;
    try {
      exists = fs.statSync(folder.cwd).isDirectory();
    } catch {
      exists = false;
    }
    folders.push({ path: folder.cwd, label: path.basename(folder.cwd) || folder.cwd, exists, sessions });
  }
  return folders.sort((a, b) => (b.sessions[0]?.updatedAt ?? '').localeCompare(a.sessions[0]?.updatedAt ?? ''));
}

/** The folder of the app's sidebar a session is listed under. */
export function folderOfAppSession(sessionId: string): string | null {
  return sidebarFolders().find((folder) => folder.sessionIds.includes(sessionId))?.cwd ?? null;
}

function titleOf(name: string | null): string | null {
  if (!name) return null;
  const line = name.split(/\r?\n/).find((entry) => entry.trim());
  return line ? line.trim().slice(0, 120) : null;
}

export interface AppSessionData {
  title: string;
  model: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  items: TimelineItem[];
}

interface Event {
  type?: string;
  timestamp?: string;
  data?: Record<string, unknown>;
}

/** What the Copilot app's own log says happened, as the chat timeline howlness renders. */
export function readAppSession(sessionId: string): AppSessionData | null {
  if (!SESSION_ID.test(sessionId)) return null;
  const workspace = readWorkspace(sessionId);
  let raw: string;
  try {
    raw = fs.readFileSync(path.join(stateDir(sessionId), 'events.jsonl'), 'utf8');
  } catch {
    return null;
  }
  const items: TimelineItem[] = [];
  const tools = new Map<string, Extract<TimelineItem, { kind: 'tool' }>>();
  const started = new Map<string, number>();
  let model: string | null = null;
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    let event: Event;
    try {
      event = JSON.parse(line) as Event;
    } catch {
      continue;
    }
    const data = event.data ?? {};
    const at = event.timestamp ?? new Date().toISOString();
    if (event.type === 'user.message') {
      const text = str(data.content);
      if (text) items.push({ kind: 'user', id: `imp_u_${items.length}`, at, text });
    } else if (event.type === 'assistant.message') {
      const text = str(data.content);
      const used = str(data.model);
      if (used) model = used;
      if (text) items.push({ kind: 'assistant', id: `imp_a_${items.length}`, at, text, ...(used ? { model: `copilot/${used}` } : {}) });
    } else if (event.type === 'tool.execution_start') {
      const callId = str(data.toolCallId);
      const name = str(data.toolName);
      if (!callId || !name) continue;
      const item: Extract<TimelineItem, { kind: 'tool' }> = {
        kind: 'tool',
        id: `imp_t_${callId}`,
        at,
        callId,
        name,
        title: str(data.toolTitle) ?? name,
        args: data.arguments,
      };
      tools.set(callId, item);
      started.set(callId, Date.parse(at));
      items.push(item);
    } else if (event.type === 'tool.execution_complete') {
      const item = tools.get(str(data.toolCallId) ?? '');
      if (!item) continue;
      const result = data.result as { content?: unknown } | undefined;
      const ok = data.success !== false;
      const found = typeof result?.content === 'string' ? result.content : '';
      const text = ok ? found : failedResultText(found, data.error, result);
      item.resultText = text.length > MAX_RESULT_CHARS ? `${text.slice(0, MAX_RESULT_CHARS)}…` : text;
      item.ok = ok;
      const begin = started.get(item.callId);
      const end = Date.parse(at);
      if (begin !== undefined && Number.isFinite(begin) && Number.isFinite(end)) item.durationMs = Math.max(0, end - begin);
    }
  }
  const firstUser = items.find((item) => item.kind === 'user');
  const named = titleOf(str(workspace?.name));
  const generic = !named || named === 'New session' || named.startsWith('<');
  const title = generic && firstUser?.kind === 'user' ? (titleOf(firstUser.text) ?? 'Imported session') : (named ?? 'Imported session');
  return { title, model, createdAt: str(workspace?.created_at), updatedAt: str(workspace?.updated_at), items };
}

/**
 * Give the Copilot CLI its own copy of a session under a new id, so the imported chat continues with the same
 * context while the original is left alone. Only the log, the workspace file and the plan are copied (not locks,
 * not scratch files). A copy the CLI cannot load is not fatal: howlness then starts a fresh conversation.
 */
export function copyAppSessionState(sourceId: string, newId: string): boolean {
  if (!SESSION_ID.test(sourceId) || !SESSION_ID.test(newId)) return false;
  const from = stateDir(sourceId);
  const to = stateDir(newId);
  try {
    if (fs.statSync(path.join(from, 'events.jsonl')).size > MAX_COPY_BYTES) return false;
    fs.mkdirSync(to, { recursive: true });
    for (const name of COPIED_FILES) {
      const source = path.join(from, name);
      if (!fs.existsSync(source)) continue;
      let text = fs.readFileSync(source, 'utf8');
      if (name === 'events.jsonl') {
        // A line the app was still writing is not valid JSON: drop it instead of copying half an event.
        const end = text.lastIndexOf('\n');
        text = end >= 0 ? text.slice(0, end + 1) : '';
      }
      if (name === 'events.jsonl' || name === 'workspace.yaml') text = text.split(sourceId).join(newId);
      if (name === 'workspace.yaml') text = text.replace(/^(client_name|last_client_name):.*$/gm, '$1: howlness');
      fs.writeFileSync(path.join(to, name), text, 'utf8');
    }
    const checkpoints = path.join(from, 'checkpoints');
    if (fs.existsSync(checkpoints)) fs.cpSync(checkpoints, path.join(to, 'checkpoints'), { recursive: true });
    return true;
  } catch {
    fs.rmSync(to, { recursive: true, force: true });
    return false;
  }
}
