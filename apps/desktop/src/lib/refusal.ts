/**
 * Plain words for a refused tool call. The engine words these for the agent and for its own checks
 * (`refusedTurnMessage` and the notices in `apps/engine/src/sessions.ts`): full paths, backticks, "Fix: …" and what
 * the Copilot CLI does with a refusal. The user wants the short version: what was blocked, by what, and why.
 */

export type RefusalSource = 'auto' | 'policy' | 'hook' | 'other';

export interface RefusedCall {
  /** The call in a few words: `read env.json`. */
  call: string;
  /** Why, one sentence, without the engine's "Fix: …". */
  why: string;
}

export interface Refusal {
  source: RefusalSource;
  /** `Auto approval blocked a tool call`. */
  title: string;
  calls: RefusedCall[];
}

const MAX_CALL = 70;
const MAX_WHY = 130;

const clamp = (text: string, max: number): string => (text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`);

/** `read C:\work\app\.env.json` → `read .env.json`: a path is shortened to its last part, anything else is kept. */
export function shortCall(call: string): string {
  // A Windows path may hold spaces ("OneDrive - Critical Techworks"): a space belongs to it when a later folder follows.
  const drivePath = /(?<![A-Za-z0-9])[A-Za-z]:[\\/](?:[^\s"'\\/]|[\\/]|\s+(?=(?!-[-\w])[^\s"'][^\\/"']*[\\/]))*/g;
  const flat = call.replace(/`/g, '').replace(drivePath, (path) => path.split(/[\\/]+/).filter(Boolean).at(-1) ?? path);
  const words = flat.trim().split(/\s+/).map((word) => {
    if (!/[\\/]/.test(word) || /^["']?[a-z][a-z0-9+.-]*:\/\//i.test(word)) return word;
    const quote = /^["']/.test(word) ? word[0]! : '';
    const parts = word.replace(/^["']|["']$/g, '').split(/[\\/]+/).filter(Boolean);
    return `${quote}${parts.at(-1) ?? word}${quote}`;
  });
  return clamp(words.join(' '), MAX_CALL);
}

/** The first sentence of a reason, the engine's "Fix: …" advice and its "auto approval blocked it:" lead-in left out. */
export function shortWhy(reason: string): string {
  const plain = reason
    .replace(/\s+Fix:.*$/s, '')
    .replace(/^(?:auto approval|the approval policy) blocked it:\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\.$/, '');
  return clamp(plain.charAt(0).toUpperCase() + plain.slice(1), MAX_WHY);
}

function sourceOf(reason: string): RefusalSource {
  if (/^auto approval blocked it/i.test(reason)) return 'auto';
  if (/approval (?:policy|settings)|"Always denied"|protected path/i.test(reason)) return 'policy';
  return 'other';
}

const TITLES: Record<RefusalSource, (what: string) => string> = {
  auto: (what) => `Auto approval blocked ${what}`,
  policy: (what) => `The approval policy blocked ${what}`,
  hook: (what) => `An agentic hook blocked ${what}`,
  other: (what) => (what === 'a tool call' ? 'A tool call was blocked' : `${what[0]!.toUpperCase()}${what.slice(1)} were blocked`),
};

function titled(source: RefusalSource, calls: RefusedCall[]): Refusal {
  return { source, title: TITLES[source](calls.length > 1 ? `${calls.length} tool calls` : 'a tool call'), calls };
}

/** What `refusedTurnMessage` (policy.ts) builds: a line for the turn, then a "- `call`: reason" line per refused call. */
export function parseRefusedTurn(text: string): Refusal | null {
  if (!text.startsWith('howlness refused ')) return null;
  const calls: RefusedCall[] = [];
  const reasons: string[] = [];
  for (const line of text.split('\n')) {
    const match = /^- `(.*)`: (.*)$/.exec(line);
    if (!match) continue;
    reasons.push(match[2]!);
    calls.push({ call: shortCall(match[1]!), why: shortWhy(match[2]!) });
  }
  const sources = new Set(reasons.map(sourceOf));
  return titled(sources.size === 1 ? [...sources][0]! : 'other', calls);
}

/**
 * The warnings a refusal can raise as a notice: an agentic hook's ("Agentic hook: reason") or the policy's
 * ("The approval policy blocked this tool (name): reason."). The refused turn's own error is `parseRefusedTurn`.
 */
export function parseRefusalNotice(text: string): Refusal | null {
  const refused = parseRefusedTurn(text);
  if (refused) return refused;
  const hook = /^Agentic hook: (.*)$/s.exec(text);
  if (hook) return titled('hook', [{ call: '', why: shortWhy(hook[1]!) }]);
  const policy = /^The approval policy blocked this tool \(([^)]*)\): (.*)$/s.exec(text);
  if (policy) return titled('policy', [{ call: policy[1]!, why: shortWhy(policy[2]!) }]);
  return null;
}

/** One line for a toast or a banner: the first call and why, and how many more there were. */
export function refusalDetail(refusal: Refusal): string {
  const [first, ...more] = refusal.calls;
  if (!first) return '';
  const line = first.call && first.why ? `${first.call} — ${first.why}` : first.call || first.why;
  return more.length ? `${line} (+${more.length} more)` : line;
}
