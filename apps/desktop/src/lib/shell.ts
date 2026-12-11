import { desktop } from './boot';

export async function openInBrowser(): Promise<void> {
  const bridge = desktop();
  if (!bridge) throw new Error('The desktop app is required to open the browser.');
  const info = await bridge.engineInfo();
  if ('browserError' in info && typeof info.browserError === 'string') throw new Error(info.browserError);
  if (!('browserUrl' in info) || typeof info.browserUrl !== 'string') {
    throw new Error('The browser interface is not available.');
  }
  await bridge.openExternal(info.browserUrl);
}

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

const NAME = /^[\w.-]+$/;

/**
 * The host and `owner/name` in what a user pastes or types for a repo: a web or clone URL
 * (`https://host/owner/name`, `.git`, `/tree/main`, `/pull/5`), `ssh://git@host/owner/name`,
 * `git@host:owner/name.git`, `host/owner/name`, or `owner/name` (host: empty, the caller picks one).
 */
export function splitRepoInput(value: string): { host: string; repo: string } | null {
  let text = value.trim().replace(/^git clone\s+/i, '').replace(/^["'<]+|["'>]+$/g, '').trim();
  let host = '';
  let parts: string[];
  const scp = /^[^@/\s]+@([^:/\s]+):(.+)$/.exec(text);
  if (scp) {
    host = scp[1]!;
    parts = scp[2]!.split('/');
    if (parts.length !== 2) return null;
  } else if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) {
    let url: URL;
    try {
      url = new URL(text);
    } catch {
      return null;
    }
    // The port of a web URL is the host's; the port of an ssh URL is only ssh's.
    host = /^https?:$/.test(url.protocol) ? url.host : url.hostname;
    try {
      parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
    } catch {
      return null;
    }
    if (parts.length < 2) return null;
    parts = parts.slice(0, 2);
  } else {
    parts = text.replace(/\/+$/, '').split('/');
    if (parts.length === 3) host = parts.shift()!;
    else if (parts.length !== 2) return null;
    if (host && !/^[\w.-]+(:\d+)?$/.test(host)) return null;
  }
  const [owner, name] = [parts[0]!, parts[1]!.replace(/\.git$/i, '')];
  if (!NAME.test(owner) || !NAME.test(name)) return null;
  return { host: host.toLowerCase(), repo: `${owner}/${name}` };
}

/**
 * What to search for while a repo is being typed: the host when the text names one (a URL, or a host this
 * machine knows followed by a slash) and the rest as the query. Empty `host` means "ask every host".
 */
export function repoSearchOf(text: string, knownHosts: string[]): { host: string; query: string } {
  const value = text.trim();
  const parsed = splitRepoInput(value);
  if (parsed?.host) return { host: parsed.host, query: parsed.repo };
  const typed = /^(?:[a-z][a-z0-9+.-]*:\/\/)?(?:[^@/\s]+@)?([\w.-]+(?::\d+)?)\/(.*)$/i.exec(value);
  const known = typed ? knownHosts.find((host) => host.toLowerCase() === typed[1]!.toLowerCase()) : undefined;
  if (typed && known) return { host: known.toLowerCase(), query: typed[2]!.replace(/\.git$/, '') };
  return { host: '', query: (parsed?.repo ?? value).replace(/\.git$/, '') };
}
