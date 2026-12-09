import { desktop } from './boot';

/** Native folder picker in the desktop shell; null in a plain browser. */
export async function pickFolder(): Promise<string | null> {
  const bridge = desktop();
  if (!bridge) return null;
  try {
    return await bridge.pickFolder();
  } catch {
    return null;
  }
}

export async function openExternal(url: string): Promise<void> {
  if (!url) return;
  const bridge = desktop();
  if (bridge) {
    try {
      await bridge.openExternal(url);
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
