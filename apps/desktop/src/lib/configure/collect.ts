import type { BulkItem } from '@howlness/protocol';
import { readZip } from './unzip';

/** Text a skill folder can carry. Anything else (images, binaries) is left out and counted. */
const TEXT_EXTENSIONS = new Set([
  'md', 'txt', 'json', 'yaml', 'yml', 'toml', 'csv', 'tsv', 'xml', 'html', 'css',
  'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'py', 'rb', 'sh', 'ps1', 'bat', 'cmd', 'sql', 'ini', 'cfg', 'env', 'prompt',
]);
const MAX_FILE = 1_000_000;

export interface CollectedFiles {
  items: BulkItem[];
  /** Files left out, each with the reason, so the review can say so. */
  skipped: string[];
}

export interface PickedFile {
  /** Path inside the picked folder or zip, or just the file name. */
  path: string;
  file: File;
}

function extensionOf(path: string): string {
  const base = path.slice(path.lastIndexOf('/') + 1);
  const dot = base.lastIndexOf('.');
  return dot <= 0 ? '' : base.slice(dot + 1).toLowerCase();
}

/** SKILL.md and LICENSE-style names have no extension but are text. */
function isTextPath(path: string): boolean {
  const ext = extensionOf(path);
  if (ext) return TEXT_EXTENSIONS.has(ext);
  return /(^|\/)(SKILL|README|LICENSE|NOTICE)$/i.test(path);
}

function isJunk(path: string): boolean {
  return /(^|\/)(\.git|node_modules|__MACOSX|\.DS_Store|Thumbs\.db)(\/|$)/.test(path);
}

function decode(bytes: Uint8Array): string | null {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return text.includes('\u0000') ? null : text;
  } catch {
    return null;
  }
}

/** Turn what the user picked or dropped (files, a folder, zips) into upload items. */
export async function collectItems(picked: PickedFile[]): Promise<CollectedFiles> {
  const items: BulkItem[] = [];
  const skipped: string[] = [];
  const add = (path: string, bytes: Uint8Array) => {
    if (isJunk(path)) return;
    if (!isTextPath(path)) {
      skipped.push(`${path}: not a text file`);
      return;
    }
    if (bytes.length > MAX_FILE) {
      skipped.push(`${path}: larger than 1 MB`);
      return;
    }
    const text = decode(bytes);
    if (text === null) {
      skipped.push(`${path}: not valid text`);
      return;
    }
    items.push({ relPath: path, content: text });
  };
  for (const { path, file } of picked) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (/\.zip$/i.test(path)) {
      try {
        for (const entry of await readZip(bytes)) add(entry.name, entry.data);
      } catch (error) {
        skipped.push(`${path}: ${error instanceof Error ? error.message : String(error)}`);
      }
    } else {
      add(path, bytes);
    }
  }
  return { items, skipped };
}

/** Files from an `<input type=file>` (a folder pick keeps `webkitRelativePath`). */
export function pickedFromInput(list: FileList | null): PickedFile[] {
  return Array.from(list ?? []).map((file) => ({ path: file.webkitRelativePath || file.name, file }));
}

interface EntryLike {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  fullPath: string;
  file?: (done: (file: File) => void, fail: (error: unknown) => void) => void;
  createReader?: () => { readEntries: (done: (entries: EntryLike[]) => void, fail: (error: unknown) => void) => void };
}

async function walk(entry: EntryLike, out: PickedFile[]): Promise<void> {
  if (entry.isFile && entry.file) {
    const file = await new Promise<File>((done, fail) => entry.file!(done, fail));
    out.push({ path: entry.fullPath.replace(/^\//, ''), file });
    return;
  }
  if (entry.isDirectory && entry.createReader) {
    const reader = entry.createReader();
    // readEntries returns a page at a time; keep going until it returns nothing.
    for (;;) {
      const batch = await new Promise<EntryLike[]>((done, fail) => reader.readEntries(done, fail));
      if (batch.length === 0) break;
      for (const child of batch) await walk(child, out);
    }
  }
}

/** Files and folders from a drop event. */
export async function pickedFromDrop(transfer: DataTransfer): Promise<PickedFile[]> {
  const out: PickedFile[] = [];
  const entries = Array.from(transfer.items ?? [])
    .map((item) => (item as DataTransferItem & { webkitGetAsEntry?: () => EntryLike | null }).webkitGetAsEntry?.() ?? null);
  if (entries.some(Boolean)) {
    for (const entry of entries) if (entry) await walk(entry, out);
    return out;
  }
  return pickedFromInput(transfer.files);
}
