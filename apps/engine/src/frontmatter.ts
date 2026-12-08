import YAML from 'yaml';

export interface Frontmatter {
  data: Record<string, unknown>;
  body: string;
  /** Set when the frontmatter exists but is not valid YAML. */
  error?: string;
}

/**
 * Split a Markdown file into its YAML frontmatter and body. Accepts CRLF, a
 * BOM and files without frontmatter (which yield an empty data object).
 */
export function readFrontmatter(raw: string): Frontmatter {
  const text = raw.replace(/^\uFEFF/, '');
  const match = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  if (!match) return { data: {}, body: text.trim() };
  let data: Record<string, unknown> = {};
  let error: string | undefined;
  try {
    const parsed = YAML.parse(match[1] ?? '');
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) data = parsed as Record<string, unknown>;
  } catch (cause) {
    error = cause instanceof Error ? cause.message : String(cause);
  }
  return { data, body: text.slice(match[0].length).trim(), error };
}

/** Serialize frontmatter and body in the same shape Copilot's `.agent.md` and `SKILL.md` use. */
export function writeFrontmatter(data: Record<string, unknown>, body: string): string {
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data)) {
    if (value === undefined || value === null || value === '') continue;
    if (Array.isArray(value) && value.length === 0) continue;
    clean[key] = value;
  }
  const yaml = YAML.stringify(clean, { lineWidth: 0 }).trimEnd();
  return `---\n${yaml}\n---\n\n${body.trim()}\n`;
}

export function stringField(data: Record<string, unknown>, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const value = data[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number') return String(value);
  }
  return undefined;
}

export function boolField(data: Record<string, unknown>, ...keys: string[]): boolean | undefined {
  for (const key of keys) {
    const value = data[key];
    if (typeof value === 'boolean') return value;
    if (value === 'true') return true;
    if (value === 'false') return false;
  }
  return undefined;
}

export function listField(data: Record<string, unknown>, ...keys: string[]): string[] | undefined {
  for (const key of keys) {
    const value = data[key];
    if (Array.isArray(value)) {
      const list = value.map((entry) => String(entry).trim()).filter(Boolean);
      if (list.length) return list;
      continue;
    }
    if (typeof value === 'string') {
      const list = value.split(',').map((entry) => entry.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
      if (list.length) return list;
    }
  }
  return undefined;
}
