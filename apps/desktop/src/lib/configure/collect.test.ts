import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { collectItems } from './collect';
import { readZip } from './unzip';

/** Build a zip by hand: one local header + data per entry, a central directory, an end record. */
function makeZip(entries: Array<{ name: string; text: string; stored?: boolean }>): Uint8Array {
  const chunks: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name);
    const raw = Buffer.from(entry.text);
    const data = entry.stored ? raw : deflateRawSync(raw);
    const method = entry.stored ? 0 : 8;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    chunks.push(local, name, data);
    const head = Buffer.alloc(46);
    head.writeUInt32LE(0x02014b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(20, 6);
    head.writeUInt16LE(method, 10);
    head.writeUInt32LE(data.length, 20);
    head.writeUInt32LE(raw.length, 24);
    head.writeUInt16LE(name.length, 28);
    head.writeUInt32LE(offset, 42);
    central.push(head, name);
    offset += local.length + name.length + data.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...chunks, directory, end]));
}

const file = (text: string, name = 'x') => new File([text], name);

describe('zip reader', () => {
  it('reads stored and deflated entries and skips folder entries', async () => {
    const bytes = makeZip([
      { name: 'pack/', text: '', stored: true },
      { name: 'pack/a/SKILL.md', text: '---\nname: a\n---\n' },
      { name: 'pack/a/notes.txt', text: 'plain', stored: true },
    ]);
    const entries = await readZip(bytes);
    expect(entries.map((entry) => entry.name)).toEqual(['pack/a/SKILL.md', 'pack/a/notes.txt']);
    expect(new TextDecoder().decode(entries[0]!.data)).toBe('---\nname: a\n---\n');
    expect(new TextDecoder().decode(entries[1]!.data)).toBe('plain');
  });

  it('rejects something that is not a zip', async () => {
    await expect(readZip(new TextEncoder().encode('hello world, not a zip file at all'))).rejects.toThrow(/zip/i);
  });
});

describe('collecting an upload', () => {
  it('keeps text files with their folder paths, from loose files and from a zip', async () => {
    const zip = makeZip([
      { name: 'bundle/b/SKILL.md', text: '# b' },
      { name: '__MACOSX/b/._SKILL.md', text: 'junk' },
      { name: 'bundle/b/logo.png', text: 'png' },
    ]);
    const result = await collectItems([
      { path: 'a/SKILL.md', file: file('# a') },
      { path: 'a/references/guide.md', file: file('guide') },
      { path: 'bundle.zip', file: new File([zip as BlobPart], 'bundle.zip') },
    ]);
    expect(result.items.map((item) => item.relPath).sort()).toEqual(['a/SKILL.md', 'a/references/guide.md', 'bundle/b/SKILL.md']);
    expect(result.skipped).toEqual(['bundle/b/logo.png: not a text file']);
  });

  it('reports a broken zip and an oversized file instead of failing the whole pick', async () => {
    const big = 'x'.repeat(1_000_001);
    const result = await collectItems([
      { path: 'broken.zip', file: file('not a zip, just text that is long enough', 'broken.zip') },
      { path: 'huge.md', file: file(big) },
      { path: 'ok.md', file: file('fine') },
    ]);
    expect(result.items.map((item) => item.relPath)).toEqual(['ok.md']);
    expect(result.skipped).toHaveLength(2);
    expect(result.skipped.some((line) => line.startsWith('broken.zip'))).toBe(true);
    expect(result.skipped.some((line) => line.startsWith('huge.md'))).toBe(true);
  });
});
