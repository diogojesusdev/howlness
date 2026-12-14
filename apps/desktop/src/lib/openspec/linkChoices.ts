import type { LocalEnvLink, LocalEnvService } from '@howlness/protocol';

/** One place a dependency can point to: the link that writes it, and the local service behind it (null for a remote one). */
export interface LinkTarget {
  link: LocalEnvLink;
  /** `Local :8081`, or the remote's name without the dependency's prefix (`ft-127965`). */
  label: string;
  local: LocalEnvService | null;
  /** The address the setting will hold: the link's value, else the service's own URL. */
  address: string;
}

export type LinkRow =
  | { kind: 'single'; link: LocalEnvLink; target: LinkTarget | null }
  | { kind: 'choice'; id: string; from: string; dependency: string; targets: LinkTarget[]; selected: LinkTarget | null; current: string };

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** The longest common start of the names, cut back to a whole `-`/`_`/`.` part. */
function commonName(names: string[]): string {
  let prefix = names[0] ?? '';
  for (const name of names) while (prefix && !name.toLowerCase().startsWith(prefix.toLowerCase())) prefix = prefix.slice(0, -1);
  if (names.some((name) => name.length > prefix.length && !/[-_.]/.test(name[prefix.length]!))) prefix = prefix.replace(/[^-_.]*$/, '');
  return prefix.replace(/[-_.]+$/, '');
}

function targetOf(link: LocalEnvLink, services: readonly LocalEnvService[], dependency: string): LinkTarget | null {
  const service = services.find((entry) => same(entry.name, link.to));
  if (!service) return null;
  const address = link.value || service.url;
  if (!service.remote) return { link, label: service.port ? `Local :${service.port}` : 'Local', local: service, address };
  const rest = dependency && link.to.toLowerCase().startsWith(dependency.toLowerCase()) ? link.to.slice(dependency.length).replace(/^[-_.]+/, '') : '';
  return { link, label: rest || link.to, local: null, address };
}

/**
 * The links of a service as the rows the user reads: links that write the same setting (one file, one key) are the
 * places one dependency can point to, so they become a single choice; any other link stays a row of its own.
 */
export function linkRows(links: readonly LocalEnvLink[], services: readonly LocalEnvService[]): LinkRow[] {
  const settingOf = (link: LocalEnvLink) => (link.type === 'file' && !link.auto && link.canToggle && typeof link.id === 'number' && link.file && link.key
    ? `${link.from.toLowerCase()}\n${link.file}\n${link.key}` : null);
  const bySetting = new Map<string, LocalEnvLink[]>();
  for (const link of links) {
    const key = settingOf(link);
    if (key) bySetting.set(key, [...(bySetting.get(key) ?? []), link]);
  }
  const rows: LinkRow[] = [];
  const done = new Set<string>();
  for (const link of links) {
    const key = settingOf(link);
    const options = key ? bySetting.get(key)! : [link];
    if (options.length < 2) {
      const local = services.find((entry) => same(entry.name, link.to) && !entry.remote);
      rows.push({ kind: 'single', link, target: link.type === 'file' ? targetOf(link, services, local?.name ?? '') : null });
      continue;
    }
    if (done.has(key!)) continue;
    done.add(key!);
    const local = options.map((option) => services.find((entry) => same(entry.name, option.to) && !entry.remote)).find(Boolean);
    const dependency = local?.name ?? (commonName(options.map((option) => option.to)) || options[0]!.to);
    const targets = options.map((option) => targetOf(option, services, dependency) ?? { link: option, label: option.to, local: null, address: option.value });
    const selected = targets.find((target) => target.link.status === 'linked') ?? null;
    const reading = options.map((option) => option.detail).find(Boolean) ?? '';
    rows.push({ kind: 'choice', id: key!, from: link.from, dependency, targets, selected, current: reading });
  }
  return rows;
}
