import type { DeltaChange, DeltaKind } from '@howlness/protocol';

/**
 * Reads an OpenSpec delta spec (the file of a change that says how a
 * capability's main spec changes) against the main spec it changes. Pure text
 * work, no files. Ported verbatim from MAI Workstation's `src/specDelta.js`.
 */

export interface Requirement {
  name: string;
  text: string;
  /** The `##` heading above it. */
  section: string | null;
}

const REQUIREMENT = /^###\s+Requirement:\s*(.+?)\s*$/;
const SECTION = /^(ADDED|MODIFIED|REMOVED|RENAMED)\s+Requirements$/i;
const FENCE = /^\s*(```|~~~)/;
const normalize = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * The requirements of a spec: `text` runs from the `### Requirement:` line to
 * the next requirement or `##` heading (its scenarios included). Headings
 * inside code fences are text.
 */
export function parseRequirements(markdown: string | null | undefined): Requirement[] {
  const out: Requirement[] = [];
  let section: string | null = null;
  let current: { name: string; section: string | null; lines: string[] } | null = null;
  let fenced = false;
  const close = () => {
    if (current) out.push({ name: current.name, section: current.section, text: current.lines.join('\n').replace(/\s+$/, '') });
    current = null;
  };
  for (const line of String(markdown ?? '').replace(/\r\n?/g, '\n').split('\n')) {
    if (FENCE.test(line)) fenced = !fenced;
    const heading = !fenced && /^##\s/.test(line) && !/^###/.test(line);
    const requirement = !fenced ? REQUIREMENT.exec(line) : null;
    if (heading) {
      close();
      section = line.replace(/^##\s+/, '').trim();
    } else if (requirement) {
      close();
      current = { name: requirement[1] ?? '', section, lines: [line] };
    } else if (current) {
      current.lines.push(line);
    }
  }
  close();
  return out;
}

/** The FROM / TO pairs of a RENAMED section. */
function parseRenames(markdown: string | null | undefined): Array<{ from: string; to: string }> {
  const out: Array<{ from: string; to: string }> = [];
  let inRenamed = false;
  let from: string | null = null;
  for (const line of String(markdown ?? '').replace(/\r\n?/g, '\n').split('\n')) {
    const heading = /^##\s+(.+?)\s*$/.exec(line);
    if (heading && !/^###/.test(line)) {
      inRenamed = /^RENAMED\s+Requirements$/i.test(heading[1] ?? '');
      from = null;
      continue;
    }
    if (!inRenamed) continue;
    const pair = /^\s*[-*]?\s*(FROM|TO)\s*:\s*`?(?:###\s*Requirement:\s*)?(.+?)`?\s*$/i.exec(line);
    if (!pair) continue;
    if ((pair[1] ?? '').toUpperCase() === 'FROM') {
      from = pair[2] ?? null;
    } else if (from) {
      out.push({ from, to: pair[2] ?? '' });
      from = null;
    }
  }
  return out;
}

export interface DeltaResult {
  changes: DeltaChange[];
  unchanged: number;
  parsed: boolean;
}

/**
 * What a delta does to its main spec. `changes` are renamed first, then
 * removed, modified and added (each in the delta's order). `mainText` is null
 * for a new capability. `unchanged` counts the main requirements the delta
 * does not touch.
 */
export function deltaChanges(deltaText: string, mainText: string | null = null): DeltaResult {
  const main = mainText === null ? [] : parseRequirements(mainText);
  const byName = new Map(main.map((req) => [normalize(req.name), req]));
  const renames = parseRenames(deltaText);
  const renamedFrom = new Map(renames.map((pair) => [normalize(pair.to), pair.from]));
  const touched = new Set<string>();
  const lookup = (name: string): Requirement | null => {
    const found = byName.get(normalize(name)) ?? byName.get(normalize(renamedFrom.get(normalize(name)) ?? ''));
    if (found) touched.add(normalize(found.name));
    return found ?? null;
  };

  const changes: DeltaChange[] = [];
  let parsed = false;
  for (const req of parseRequirements(deltaText)) {
    const kind = SECTION.exec(req.section ?? '')?.[1]?.toLowerCase() as DeltaKind | undefined;
    if (!kind) continue;
    parsed = true;
    if (kind === 'added') {
      const existing = byName.get(normalize(req.name));
      if (existing) touched.add(normalize(existing.name));
      changes.push({ kind, name: req.name, before: null, after: req.text, ...(existing && { exists: true }) });
    } else if (kind === 'modified') {
      const before = lookup(req.name);
      changes.push({ kind, name: req.name, before: before?.text ?? null, after: req.text, ...(!before && { missing: true }) });
    } else if (kind === 'removed') {
      const before = lookup(req.name);
      const reason = /\*\*Reason\*\*\s*:\s*(.+)/i.exec(req.text)?.[1]?.trim() ?? null;
      changes.push({ kind, name: req.name, before: before?.text ?? null, after: null, reason, ...(!before && { missing: true }) });
    }
  }
  for (const { from, to } of renames) {
    parsed = true;
    const before = byName.get(normalize(from));
    if (before) touched.add(normalize(before.name));
    changes.push({ kind: 'renamed', name: to, from, before: before?.text ?? null, after: null, ...(!before && { missing: true }) });
  }
  const order: Record<DeltaKind, number> = { renamed: 0, removed: 1, modified: 2, added: 3 };
  changes.sort((a, b) => order[a.kind] - order[b.kind]);
  return { changes, unchanged: main.filter((req) => !touched.has(normalize(req.name))).length, parsed };
}
