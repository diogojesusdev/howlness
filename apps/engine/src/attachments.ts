import fs from 'node:fs';
import path from 'node:path';
import type { AttachmentRef } from '@howlness/protocol';
import { paths, shortId } from './paths.js';
import { ensureDir, readJson, writeJson } from './store.js';

const MAX_FILE_BYTES = 25 * 1024 * 1024;
const TEXT_EXT = new Set(['.txt', '.md', '.markdown', '.json', '.yaml', '.yml', '.toml', '.ini', '.csv', '.tsv', '.log', '.xml', '.html', '.css', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.py', '.java', '.kt', '.go', '.rs', '.c', '.h', '.cpp', '.hpp', '.cs', '.rb', '.php', '.sh', '.ps1', '.sql', '.gradle', '.properties', '.env']);
const DOC_EXT = new Set(['.pdf', '.docx', '.doc', '.xlsx', '.xls', '.pptx', '.rtf', '.odt']);

interface StoredAttachment extends AttachmentRef {
  file: string;
  createdAt: string;
  textFile?: string;
}

export class AttachmentStore {
  #items = new Map<string, StoredAttachment>();

  constructor() {
    ensureDir(paths.attachments());
    const list = readJson<StoredAttachment[]>(paths.attachmentsIndex(), []);
    for (const item of list) this.#items.set(item.id, item);
  }

  #save(): void {
    writeJson(paths.attachmentsIndex(), [...this.#items.values()]);
  }

  list(): AttachmentRef[] {
    return [...this.#items.values()].map(({ file: _file, textFile: _text, createdAt: _created, ...ref }) => ref);
  }

  get(id: string): StoredAttachment | null {
    return this.#items.get(id) ?? null;
  }

  add({ name, mime, bytes }: { name: string; mime: string; bytes: Buffer }): AttachmentRef {
    if (bytes.length > MAX_FILE_BYTES) throw Object.assign(new Error('Attachment is larger than 25 MB'), { status: 413 });
    const ext = path.extname(name).toLowerCase();
    const kind: AttachmentRef['kind'] = mime.startsWith('image/') ? 'image' : DOC_EXT.has(ext) ? 'document' : 'text';
    const id = shortId('att');
    const file = path.join(paths.attachments(), `${id}${ext || '.bin'}`);
    fs.writeFileSync(file, bytes);
    const ref: AttachmentRef = {
      id,
      name,
      mime: mime || 'application/octet-stream',
      size: bytes.length,
      kind,
    };
    this.#items.set(id, { ...ref, file, createdAt: new Date().toISOString() });
    this.#save();
    return ref;
  }

  /** Text the model should see: raw text files, or extracted document content. */
  async textOf(id: string): Promise<string | null> {
    const item = this.#items.get(id);
    if (!item) return null;
    if (item.textFile && fs.existsSync(item.textFile)) return fs.readFileSync(item.textFile, 'utf8');
    if (item.kind === 'image') return null;
    const ext = path.extname(item.name).toLowerCase();
    let text: string | null = null;
    try {
      if (item.kind === 'text') {
        text = fs.readFileSync(item.file, 'utf8');
      } else if (ext === '.pdf') {
        text = await extractPdf(item.file);
      } else if (ext === '.docx' || ext === '.doc') {
        text = await extractDocx(item.file);
      } else if (ext === '.xlsx' || ext === '.xls') {
        text = await extractXlsx(item.file);
      } else if (ext === '.pptx') {
        text = await extractPptx(item.file);
      } else {
        text = fs.readFileSync(item.file, 'utf8');
      }
    } catch (error) {
      return `[could not read ${item.name}: ${error instanceof Error ? error.message : String(error)}]`;
    }
    if (text == null) return null;
    const clipped = text.length > 120_000 ? `${text.slice(0, 120_000)}\n…[truncated]` : text;
    item.textFile = path.join(paths.attachments(), `${id}.txt`);
    fs.writeFileSync(item.textFile, clipped, 'utf8');
    item.extractedChars = clipped.length;
    this.#save();
    return clipped;
  }

  /** Images travel as content blocks; everything else as text. */
  async imageOf(id: string): Promise<{ data: string; mimeType: string } | null> {
    const item = this.#items.get(id);
    if (!item || item.kind !== 'image') return null;
    const bytes = fs.readFileSync(item.file);
    return { data: bytes.toString('base64'), mimeType: item.mime };
  }
}

async function extractPdf(file: string): Promise<string> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const data = new Uint8Array(fs.readFileSync(file));
  const doc = await pdfjs.getDocument({ data, useSystemFonts: true }).promise;
  const pages: string[] = [];
  const maxPages = Math.min(doc.numPages, 40);
  for (let i = 1; i <= maxPages; i += 1) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    const text = content.items
      .map((item: unknown) => (typeof (item as { str?: string }).str === 'string' ? (item as { str: string }).str : ''))
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    pages.push(`## Page ${i}\n${text}`);
  }
  if (doc.numPages > maxPages) pages.push(`\n[…${doc.numPages - maxPages} more pages]`);
  return pages.join('\n\n');
}

async function extractDocx(file: string): Promise<string> {
  const mammothModule: any = await import('mammoth');
  const mammoth = mammothModule.default ?? mammothModule;
  const result = await mammoth.convertToMarkdown({ path: file });
  return result.value;
}

async function extractXlsx(file: string): Promise<string> {
  const XLSX = await import('xlsx');
  const book = XLSX.readFile(file, { cellDates: true });
  const parts: string[] = [];
  for (const name of book.SheetNames.slice(0, 20)) {
    const sheet = book.Sheets[name];
    if (!sheet) continue;
    const csv = XLSX.utils.sheet_to_csv(sheet, { blankrows: false });
    const lines = csv.split('\n').slice(0, 800);
    parts.push(`## Sheet: ${name}\n${lines.join('\n')}${csv.split('\n').length > 800 ? '\n[…truncated]' : ''}`);
  }
  return parts.join('\n\n');
}

async function extractPptx(file: string): Promise<string> {
  const JSZip = (await import('jszip')).default;
  const zip = await JSZip.loadAsync(fs.readFileSync(file));
  const slides = Object.keys(zip.files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
    .sort((a, b) => {
      const na = Number(/(\d+)/.exec(a)?.[1] ?? 0);
      const nb = Number(/(\d+)/.exec(b)?.[1] ?? 0);
      return na - nb;
    });
  const parts: string[] = [];
  for (const name of slides) {
    const xml = await zip.files[name]?.async('string');
    if (!xml) continue;
    const texts = [...xml.matchAll(/<a:t>([\s\S]*?)<\/a:t>/g)].map((match) => decodeXml(match[1] ?? ''));
    const notes = [...xml.matchAll(/<p:ph[^>]*type="body"[^>]*\/>[\s\S]*?<a:t>([\s\S]*?)<\/a:t>/g)].map((m) => decodeXml(m[1] ?? ''));
    parts.push(`## Slide ${parts.length + 1}\n${[...texts, ...notes].filter(Boolean).join('\n')}`);
  }
  return parts.join('\n\n');
}

function decodeXml(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .trim();
}
