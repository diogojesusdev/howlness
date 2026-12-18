import fs from 'node:fs';
import path from 'node:path';

/**
 * The launchers howlness starts MCP servers through (uvx, npx) as found on PATH, without running anything: the first
 * folder of PATH that holds a file of one of the given names wins. The names differ per platform (Windows keeps
 * `uvx.exe` and `npx.cmd`), so the caller passes them; the host's path rules split PATH and join the folder and name.
 */
export function binaryOnPath(names: readonly string[], env: Record<string, string | undefined> = process.env): string | null {
  const dirs = (env.PATH ?? env.Path ?? '').split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    for (const name of names) {
      const candidate = path.join(dir, name);
      try {
        if (fs.statSync(candidate).isFile()) return candidate;
      } catch {
        // not in this folder
      }
    }
  }
  return null;
}

/** `npx` as found on PATH (Windows: `npx.cmd`, `npx.exe` or `npx`), or null. */
export function npxBinary(platform: string = process.platform, env: Record<string, string | undefined> = process.env): string | null {
  return binaryOnPath(platform === 'win32' ? ['npx.cmd', 'npx.exe', 'npx'] : ['npx'], env);
}

/** `uvx` as found on PATH (Windows: `uvx.exe`), or null. */
export function uvxOnPath(platform: string = process.platform, env: Record<string, string | undefined> = process.env): string | null {
  return binaryOnPath([platform === 'win32' ? 'uvx.exe' : 'uvx'], env);
}
