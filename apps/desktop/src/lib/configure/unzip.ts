/**
 * A small zip reader for the Configure tab's bulk upload: stored and deflated
 * entries only, which is what every normal zip tool writes. It uses the
 * browser's own `DecompressionStream`, so no archive library is needed.
 */

export interface ZipEntry {
  /** Path inside the archive, with forward slashes. */
  name: string;
  data: Uint8Array;
}

const MAX_ENTRIES = 2000;
/** Refuse an archive that would unpack to more than this (a zip bomb guard). */
const MAX_UNPACKED = 50_000_000;

function u16(view: DataView, at: number): number {
  return view.getUint16(at, true);
}

function u32(view: DataView, at: number): number {
  return view.getUint32(at, true);
}

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function readZip(bytes: Uint8Array): Promise<ZipEntry[]> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // The end-of-central-directory record sits in the last 64 KB.
  let eocd = -1;
  for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 22 - 65_535); at -= 1) {
    if (u32(view, at) === 0x06054b50) {
      eocd = at;
      break;
    }
  }
  if (eocd < 0) throw new Error('That does not look like a zip file.');
  const count = u16(view, eocd + 10);
  let at = u32(view, eocd + 16);
  if (count > MAX_ENTRIES) throw new Error(`The zip has too many files (${count}).`);
  const decoder = new TextDecoder();
  const entries: ZipEntry[] = [];
  let unpacked = 0;
  for (let index = 0; index < count; index += 1) {
    if (u32(view, at) !== 0x02014b50) throw new Error('The zip file is damaged.');
    const flags = u16(view, at + 8);
    const method = u16(view, at + 10);
    const compressed = u32(view, at + 20);
    const size = u32(view, at + 24);
    const nameLength = u16(view, at + 28);
    const extraLength = u16(view, at + 30);
    const commentLength = u16(view, at + 32);
    const local = u32(view, at + 42);
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength)).replace(/\\/g, '/');
    at += 46 + nameLength + extraLength + commentLength;
    if (name.endsWith('/')) continue; // a folder entry
    if (flags & 1) throw new Error('Encrypted zip files are not supported.');
    unpacked += size;
    if (unpacked > MAX_UNPACKED) throw new Error('The zip unpacks to more than 50 MB.');
    if (u32(view, local) !== 0x04034b50) throw new Error('The zip file is damaged.');
    const start = local + 30 + u16(view, local + 26) + u16(view, local + 28);
    const raw = bytes.subarray(start, start + compressed);
    if (method === 0) entries.push({ name, data: raw });
    else if (method === 8) entries.push({ name, data: await inflateRaw(raw) });
    else throw new Error(`${name} uses a zip compression method that is not supported.`);
  }
  return entries;
}
