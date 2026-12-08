import { isTauri } from './boot';

/** Native folder picker in the desktop shell; null in a plain browser. */
export async function pickFolder(): Promise<string | null> {
  if (!(await isTauri())) return null;
  try {
    const { open } = await import('@tauri-apps/plugin-dialog');
    const picked = await open({ directory: true, multiple: false, title: 'Choose a folder' });
    return typeof picked === 'string' ? picked : null;
  } catch {
    return null;
  }
}

export async function openExternal(url: string): Promise<void> {
  if (!url) return;
  if (await isTauri()) {
    try {
      const { openUrl } = await import('@tauri-apps/plugin-opener');
      await openUrl(url);
      return;
    } catch {
      // fall through to window.open
    }
  }
  window.open(url, '_blank', 'noreferrer');
}

export function splitRepoInput(value: string): { host: string; repo: string } | null {
  const text = value.trim().replace(/\.git$/, '');
  const full = /^([\w.-]+(:\d+)?)\/([\w.-]+\/[\w.-]+)$/.exec(text);
  if (full) return { host: full[1]!, repo: full[3]! };
  const short = /^([\w.-]+\/[\w.-]+)$/.exec(text);
  if (short) return { host: '', repo: short[1]! };
  return null;
}
