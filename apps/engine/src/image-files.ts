import fs from 'node:fs';
import path from 'node:path';

/**
 * A picture on this machine that markdown points at (`![](docs/shot.png)` in a reply or an artifact, ADR-0115). Only
 * image files are served, and never from a network path: the page loads the picture by itself, so a reply that named
 * `\\host\share\x.png` would make Windows sign in to that host without the user doing anything.
 */

const TYPES: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.avif': 'image/avif', '.bmp': 'image/bmp', '.svg': 'image/svg+xml',
};
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;

const isNetworkPath = (value: string): boolean => /^[\\/]{2}/.test(value);

/** The file and its type, resolving a relative path against each base in turn; null when there is no such picture. */
export function findImageFile(wanted: string, bases: Array<string | null | undefined>): { file: string; mime: string } | null {
  const name = wanted.replace(/^file:\/\/\/?(?=[a-z]:)/i, '').replace(/^file:\/\//i, '');
  const mime = TYPES[path.extname(name).toLowerCase()];
  if (!mime || isNetworkPath(name)) return null;
  const candidates = path.isAbsolute(name) ? [name] : bases.filter((base): base is string => !!base).map((base) => path.resolve(base, name));
  for (const candidate of candidates) {
    if (isNetworkPath(candidate)) continue;
    try {
      // A link inside the folder may itself point at a share: read where it points before following it.
      const real = fs.realpathSync(candidate);
      if (isNetworkPath(real)) continue;
      const stat = fs.statSync(real);
      if (stat.isFile() && stat.size <= MAX_IMAGE_BYTES) return { file: real, mime };
    } catch {
      // not there: try the next base
    }
  }
  return null;
}

/** An SVG opened on its own must not run scripts in the engine's origin. */
export function imageHeaders(mime: string): Record<string, string> {
  return {
    'content-type': mime,
    'cache-control': 'private, max-age=60',
    'x-content-type-options': 'nosniff',
    'content-security-policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'",
  };
}

/**
 * An HTML artifact runs sandboxed with no token, so its screenshot and artifact pictures are put in the page as data
 * when it is served. File paths are deliberately not: the page's own scripts could read whatever was put there.
 */
export function inlineHtmlImages(
  html: string,
  load: (kind: 'image' | 'artifact', id: string) => { mime: string; data: Buffer } | null,
): string {
  return html.replace(/(\bsrc\s*=\s*["']?|url\(\s*["']?)howlness:(image|artifact)\/([\w-]+)/gi, (all, lead: string, kind: string, id: string) => {
    const found = load(kind.toLowerCase() as 'image' | 'artifact', id);
    return found && found.mime.startsWith('image/') ? `${lead}data:${found.mime};base64,${found.data.toString('base64')}` : all;
  });
}
