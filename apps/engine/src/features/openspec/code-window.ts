import fs from 'node:fs/promises';
import type { PrCodeWindow } from '@howlness/protocol';
import { safeJoin } from '../../files.js';
import { HttpError } from '../../server.js';

/** The most lines one window returns, and the largest file it reads. */
export const MAX_WINDOW = 200;
const MAX_FILE = 2 * 1024 * 1024;

/** Lines `from`..`to` (1-based, inclusive) of a text, clamped to the file and to MAX_WINDOW lines. */
export function windowOf(text: string, from: number, to: number): { start: number; lines: string[]; total: number } {
  const all = text.replace(/\r?\n$/, '').split(/\r?\n/);
  const start = Math.min(Math.max(1, Math.floor(from)), all.length);
  const end = Math.min(all.length, Math.max(start, Math.floor(to)), start + MAX_WINDOW - 1);
  return { start, lines: all.slice(start - 1, end), total: all.length };
}

/** Reads lines of `file` inside `dir`, refusing paths that leave it, binary files and huge files. */
export async function readCodeWindow(dir: string, file: string, from: number, to: number): Promise<PrCodeWindow> {
  const full = safeJoin(dir, file);
  const stat = await fs.stat(full).catch(() => null);
  if (!stat?.isFile()) throw new HttpError(404, 'That file is not in the checkout.');
  if (stat.size > MAX_FILE) throw new HttpError(413, 'That file is too large to show.');
  const text = await fs.readFile(full, 'utf8');
  if (text.includes('\u0000')) throw new HttpError(415, 'That file is binary.');
  return { path: file, ...windowOf(text, from, to) };
}
