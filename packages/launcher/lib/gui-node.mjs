import fs from 'node:fs';
import path from 'node:path';
import { readState, updateState } from './state.mjs';

const IMAGE_SUBSYSTEM_WINDOWS_GUI = 2;

/**
 * A copy of a Windows executable that Windows starts without a console window: the one byte-pair that says "console
 * program" in its PE header (Subsystem, 3) becomes "windowed program" (2), the same thing pythonw.exe is to python.exe.
 * Nothing else about the program changes. Throws when the bytes are not a PE file.
 */
export function asWindowedExe(buffer) {
  const pe = buffer.length > 0x40 ? buffer.readUInt32LE(0x3c) : 0;
  if (!pe || pe + 24 + 70 > buffer.length || buffer.toString('latin1', pe, pe + 4) !== 'PE\0\0') throw new Error('not a Windows executable');
  // Optional header starts 24 bytes into the PE header; Subsystem is 68 bytes into it, for both PE32 and PE32+.
  const copy = Buffer.from(buffer);
  copy.writeUInt16LE(IMAGE_SUBSYSTEM_WINDOWS_GUI, pe + 24 + 68);
  return copy;
}

/**
 * <home>/bin/howlnessw.exe: node without a console window, for the shortcut and the background update, so nothing flashes
 * or stays open when howlness starts. Written again only when the node it was copied from changed. Null off Windows, or
 * when the copy cannot be made (the caller then falls back to the plain node, which only costs a minimized console).
 */
export function ensureWindowedNode(ctx) {
  if (process.platform !== 'win32') return null;
  try {
    const source = ctx.node;
    const stat = fs.statSync(source);
    const target = path.join(ctx.layout.home, 'bin', 'howlnessw.exe');
    const recorded = JSON.stringify({ source, size: stat.size, mtimeMs: Math.round(stat.mtimeMs) });
    if (fs.existsSync(target) && readState(ctx.layout.state).windowedNode === recorded) return target;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, asWindowedExe(fs.readFileSync(source)));
    updateState(ctx.layout.state, { windowedNode: recorded });
    return target;
  } catch (error) {
    ctx.log.warn(`could not make the window-less node: ${error.message}`);
    return null;
  }
}
