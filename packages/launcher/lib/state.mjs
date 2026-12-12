import fs from 'node:fs';
import path from 'node:path';

/**
 * state.json: which payload version is `active`, which one came before it (`previous`, for rollback), which one is
 * downloaded and checked but not started yet (`pending`), and the bookkeeping around that.
 */
export const DEFAULT_STATE = {
  active: null,
  previous: null,
  pending: null,
  heldBack: null,
  failures: 0,
  lastCheck: null,
  channel: 'latest',
  /** `full` (OpenRouter + Copilot CLI) or `copilot` (Copilot CLI only, no PI packages). */
  edition: 'full',
  nodePath: null,
  lastError: null,
  launcherOutdated: null,
  shortcut: null,
};

export function readState(file) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return { ...DEFAULT_STATE, ...(parsed && typeof parsed === 'object' ? parsed : {}) };
  } catch {
    return { ...DEFAULT_STATE };
  }
}

/** Written to a sibling file and renamed, so a crash never leaves half a state.json for the app to read. */
export function writeState(file, state) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(state, null, 2)}\n`);
  fs.renameSync(temp, file);
}

/** Reads, applies a change, writes. Returns the new state. */
export function updateState(file, change) {
  const state = readState(file);
  const next = typeof change === 'function' ? (change(state) ?? state) : { ...state, ...change };
  writeState(file, next);
  return next;
}
