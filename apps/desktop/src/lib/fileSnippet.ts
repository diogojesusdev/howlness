import hljs from 'highlight.js/lib/common';
import { api } from './api';
import { fileLanguage } from './fileTypes';
import { isOutsideFilePath } from './internalLinks';

/** Reading a few lines of a file for a hover card or an inline snippet. Pure helpers first, then a small cached reader. */

/**
 * The lines a reference means, clamped to a file of `total` lines. No range is the whole file, `to` missing is the one
 * line `from`. `null` when the range starts past the end of the file.
 */
export function clampRange(total: number, from: number | null, to: number | null): { from: number; to: number; clamped: boolean } | null {
  if (total <= 0) return from === null ? { from: 1, to: 0, clamped: false } : null;
  if (from === null) return { from: 1, to: total, clamped: false };
  const start = Math.max(1, from);
  if (start > total) return null;
  const wanted = Math.max(start, to ?? start);
  return { from: start, to: Math.min(total, wanted), clamped: wanted > total };
}

/** The lines of a text as a file shows them: a trailing newline does not make one more line. */
export function textLines(content: string): string[] {
  const lines = content.split(/\r?\n/);
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/** highlight.js output cut into one HTML string per line, closing and reopening the spans a line break runs through. */
export function splitHighlighted(html: string): string[] {
  const out: string[] = [];
  const open: string[] = [];
  let line = '';
  for (const part of html.split(/(<span[^>]*>|<\/span>|\n)/)) {
    if (part === '\n') {
      out.push(line + '</span>'.repeat(open.length));
      line = open.join('');
    } else {
      if (part.startsWith('<span')) open.push(part);
      else if (part === '</span>') open.pop();
      line += part;
    }
  }
  out.push(line + '</span>'.repeat(open.length));
  return out;
}

const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function highlightLines(lines: string[], path: string): string[] {
  const lang = fileLanguage(path);
  const text = lines.join('\n');
  if (!lang || !hljs.getLanguage(lang) || text.length > 60_000) return lines.map(escape);
  try {
    return splitHighlighted(hljs.highlight(text, { language: lang, ignoreIllegals: true }).value);
  } catch {
    return lines.map(escape);
  }
}

export type Snippet =
  | { status: 'ok'; path: string; from: number; to: number; total: number; clamped: boolean; lines: string[]; artifact?: { title: string; id: string | null } }
  | { status: 'error'; path: string; message: string };

const TTL_MS = 10_000;
const cache = new Map<string, { at: number; etag: string; content: string; path: string; artifact?: { title: string; id: string | null } }>();

const NOT_FOUND = /not found|ENOENT|no such|404/i;

type Read = { content: string; binary: boolean; etag?: string };

/**
 * The one file of the workspace whose path ends with `path`, for a reference an agent shortened
 * (`requirements-review/SKILL.md` for `plugins/token-core/skills/requirements-review/SKILL.md`). None when no file or
 * more than one matches: guessing between two would show the wrong file.
 */
async function bySuffix(base: string, path: string): Promise<string | null> {
  if (!base.startsWith('/api/scopes/')) return null;
  const tail = path.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
  if (!tail) return null;
  const { entries } = await api.get<{ entries: Array<{ path: string; dir: boolean }> }>(`${base}/files?q=${encodeURIComponent(tail)}`);
  const hits = entries.filter((entry) => !entry.dir && entry.path.toLowerCase().endsWith(`/${tail}`));
  return hits.length === 1 ? hits[0]!.path : null;
}

/**
 * Reads `path` through `base` (`/api/scopes/<id>` or `/api/sessions/<id>`) and cuts the range out. Files are kept ten
 * seconds. A file that is not there is looked for in the code repos of the workspace's change (`codeFileUrl`, the
 * OpenSpec `code-file` route): a store session cites files of the repos it works on. Then it is looked for among the
 * files a session linked from its own state folder (`linkedUrl`, `/api/sessions/<id>/linked-file`): those are artifacts.
 */
export async function readSnippet(base: string, path: string, from: number | null, to: number | null, codeFileUrl: string | null = null, linkedUrl: string | null = null): Promise<Snippet> {
  const key = `${base}\n${path}\n${linkedUrl ?? ''}`;
  let hit = cache.get(key);
  if (!hit || Date.now() - hit.at > TTL_MS) {
    const notFound = (error: unknown) => NOT_FOUND.test(error instanceof Error ? error.message : String(error));
    try {
      let artifact: { title: string; id: string | null } | undefined;
      let found = path;
      const explicit = isOutsideFilePath(path) && base.startsWith('/api/scopes/');
      const file = await (explicit
        ? api.get<Read & { unavailable: boolean; absolutePath: string }>(`${base}/referenced-file?path=${encodeURIComponent(path)}`).then((read) => {
          if (read.unavailable) throw new Error('Preview unavailable: this file is binary, missing, or looks like a credential. Click to open in VS Code.');
          found = read.absolutePath;
          return read;
        })
        : api.get<Read>(`${base}/file?path=${encodeURIComponent(path)}`))
        .catch(async (error): Promise<Read> => {
          if (explicit) throw error;
          if (!notFound(error)) throw error;
          if (codeFileUrl) {
            try {
              return await api.get<Read>(`${codeFileUrl}${codeFileUrl.includes('?') ? '&' : '?'}path=${encodeURIComponent(path)}`);
            } catch (inner) {
              if (!notFound(inner)) throw inner;
            }
          }
          if (linkedUrl) {
            try {
              const linked = await api.get<Read & { title: string; artifact: { id: string } | null }>(`${linkedUrl}?path=${encodeURIComponent(path)}`);
              artifact = { title: linked.title, id: linked.artifact?.id ?? null };
              return linked;
            } catch (inner) {
              if (!notFound(inner)) throw inner;
            }
          }
          const full = await bySuffix(base, path).catch(() => null);
          if (!full) throw error;
          found = full;
          return await api.get<Read>(`${base}/file?path=${encodeURIComponent(full)}`);
        });
      if (file.binary) return { status: 'error', path, message: 'Binary file: it cannot be shown.' };
      hit = { at: Date.now(), etag: file.etag ?? '', content: file.content, path: found, artifact };
      cache.set(key, hit);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { status: 'error', path, message: NOT_FOUND.test(message) ? 'File not found.' : message };
    }
  }
  const all = textLines(hit.content);
  const range = clampRange(all.length, from, to);
  if (!range) return { status: 'error', path, message: `Range past the end: the file has ${all.length} line${all.length === 1 ? '' : 's'}.` };
  return { status: 'ok', path: hit.path, ...range, total: all.length, lines: all.slice(range.from - 1, range.to), ...(hit.artifact ? { artifact: hit.artifact } : {}) };
}
