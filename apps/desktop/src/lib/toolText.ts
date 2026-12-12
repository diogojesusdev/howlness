/** The text a tool card shows for a call, shared with the in-session search so both read the same words. */
export function toolArgText(args: unknown): string {
  if (args === undefined || args === null) return '';
  if (typeof args === 'string') return args;
  try {
    const value = args as Record<string, unknown>;
    if (typeof value.command === 'string') return value.command;
    if (typeof value.path === 'string') return value.path;
    if (typeof value.query === 'string') return value.query;
    if (typeof value.expression === 'string') return value.expression;
    return JSON.stringify(value, null, 2);
  } catch {
    return String(args);
  }
}

/** The name a card shows: `mcp__server__tool` reads as `server · tool`. */
export function toolDisplayName(name: string): string {
  if (!name.startsWith('mcp__')) return name;
  const [, server, ...tool] = name.split('__');
  return `${server ?? 'mcp'} · ${tool.join('__')}`;
}
