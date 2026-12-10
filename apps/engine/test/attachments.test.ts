import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import { tempDir } from './helpers/tmp.js';

/**
 * Document attachments reach the model as text (PLAN D10): PDF, Word, Excel and
 * PowerPoint are extracted once and cached next to the file.
 */
let dataDir = '';
let previous: string | undefined;

beforeAll(async () => {
  previous = process.env.HOWLNESS_DATA_DIR;
  dataDir = tempDir('attachments-');
  process.env.HOWLNESS_DATA_DIR = dataDir;
  // The extractors import their libraries on first use. Load them here, so a cold load of mammoth or pdf.js on a
  // busy machine (it has taken over 10 s) is not charged to whichever test happens to run first.
  await Promise.all([import('pdfjs-dist/legacy/build/pdf.mjs'), import('mammoth'), import('xlsx'), import('jszip')]);
}, 120_000);

afterAll(() => {
  if (previous === undefined) delete process.env.HOWLNESS_DATA_DIR;
  else process.env.HOWLNESS_DATA_DIR = previous;
  fs.rmSync(dataDir, { recursive: true, force: true });
});

/** A one-page PDF with one line of text, with a correct cross-reference table. */
function pdfWith(text: string): Buffer {
  const stream = `BT /F1 18 Tf 40 100 Td (${text}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let body = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((object, index) => {
    offsets.push(body.length);
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, 'latin1');
}

async function docxWith(paragraphs: string[]): Promise<Buffer> {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'
    + '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  zip.file('word/document.xml', '<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'
    + paragraphs.map((text) => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`).join('') + '</w:body></w:document>');
  return zip.generateAsync({ type: 'nodebuffer' });
}

async function pptxWith(slides: string[][]): Promise<Buffer> {
  const zip = new JSZip();
  slides.forEach((texts, index) => {
    zip.file(`ppt/slides/slide${index + 1}.xml`, '<p:sld xmlns:p="p" xmlns:a="a"><p:cSld><p:spTree>'
      + texts.map((text) => `<p:sp><p:txBody><a:p><a:r><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp>`).join('') + '</p:spTree></p:cSld></p:sld>');
  });
  return zip.generateAsync({ type: 'nodebuffer' });
}

function xlsxWith(rows: unknown[][]): Buffer {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), 'Prices');
  return XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

describe('document attachments', () => {
  const store = async () => new (await import('../src/attachments.js')).AttachmentStore();

  it('extracts the text of a PDF, page by page', async () => {
    const attachments = await store();
    const ref = attachments.add({ name: 'spec.pdf', mime: 'application/pdf', bytes: pdfWith('Hello from the PDF') });
    expect(ref.kind).toBe('document');
    expect(await attachments.textOf(ref.id)).toBe('## Page 1\nHello from the PDF');
  });

  it('extracts a Word document as Markdown', async () => {
    const attachments = await store();
    const ref = attachments.add({ name: 'notes.docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', bytes: await docxWith(['First paragraph', 'Second paragraph']) });
    const text = await attachments.textOf(ref.id);
    expect(text).toContain('First paragraph');
    expect(text).toContain('Second paragraph');
  });

  it('extracts every sheet of a workbook as CSV', async () => {
    const attachments = await store();
    const ref = attachments.add({ name: 'prices.xlsx', mime: 'application/octet-stream', bytes: xlsxWith([['Item', 'Price'], ['Widget', 3]]) });
    expect(await attachments.textOf(ref.id)).toBe('## Sheet: Prices\nItem,Price\nWidget,3');
  });

  it('extracts the slides of a presentation in order', async () => {
    const attachments = await store();
    const ref = attachments.add({ name: 'deck.pptx', mime: 'application/octet-stream', bytes: await pptxWith([['Title slide'], ['Agenda', 'Q &amp; A']]) });
    expect(await attachments.textOf(ref.id)).toBe('## Slide 1\nTitle slide\n\n## Slide 2\nAgenda\nQ & A');
  });

  it('says when a document cannot be read, instead of failing the message', async () => {
    const attachments = await store();
    const ref = attachments.add({ name: 'broken.docx', mime: 'application/octet-stream', bytes: Buffer.from('not a zip') });
    expect(await attachments.textOf(ref.id)).toMatch(/^\[could not read broken\.docx: /);
  });

  it('keeps the extracted text, so the next read does not parse again', async () => {
    const attachments = await store();
    const ref = attachments.add({ name: 'once.pdf', mime: 'application/pdf', bytes: pdfWith('Cached') });
    await attachments.textOf(ref.id);
    const stored = attachments.get(ref.id)!;
    expect(stored.extractedChars).toBeGreaterThan(0);
    fs.writeFileSync(stored.file, 'garbage');
    expect(await attachments.textOf(ref.id)).toContain('Cached');
  });
});
