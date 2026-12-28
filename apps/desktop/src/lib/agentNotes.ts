/**
 * Reads the short notes an agent writes between its steps. A note usually says what it just found and what it does
 * next ("Every click sends a request. I'll reproduce that in a test."): the first half belongs to the steps before it,
 * the second names the steps after it. A `Decision:` line is a choice the agent made, with its reason.
 */

export interface Decision { title: string; why: string }
export interface AgentNote {
  /** What the agent said it does next, as a heading; '' when it did not say. */
  title: string;
  /** What it said besides that, before it: the finding of the steps that came first. */
  found: string;
  decisions: Decision[];
  /** The note says more than title, finding and decisions show, so opening the chapter shows it whole. */
  more: boolean;
}

export const TITLE_MAX = 120;
export const FOUND_MAX = 220;

const DECISION = /^\s*(?:[-*>]\s+)?(?:\*\*|__)?Decision(?:\*\*|__)?\s*:\s*(?:\*\*|__)?\s*(\S.*)$/i;
const BLOCK = /^\s*(?:```|~~~|\||[-*+]\s|\d+[.)]\s|#{1,6}\s|<)/;
const FILLER = "(?:(?:okay|ok|great|good|now|next|then|first|so|alright|right|perfect|finally|also|and)\\b[,:.!]?\\s+)*";
const SOON = '(?:(?:now|first|also|then|next|just|quickly)\\s+)*';
/** "I'll", "Let me", "I'm going to", "I'm checking": the start of a sentence that says what comes next. */
const INTENT = new RegExp(`^${FILLER}(?:(?:i['’]ll|i will|let me|let['’]s|i need to|i want to|time to|(?:i['’]m|i am) ${SOON}(?:going|about) to)\\s+${SOON}|(?:i['’]m|i am)\\s+${SOON}(?=[a-z-]+ing\\b))`, 'i');
const GERUND = new RegExp(`^${FILLER}(?!(?:nothing|everything|something|anything|during|string|existing|missing|remaining|warning|according)\\b)[a-z-]{2,}ing\\b`, 'i');
/** Enough English to tell a finding from a plan in another language, where the words above say nothing. */
const ENGLISH = /\b(?:the|is|are|was|were|it|this|that|and|has|have|does|not|no|passes|fails|works|confirmed|found)\b/i;

const plain = (text: string): string => text.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[*`]+|(?<!\w)_+|_+(?!\w)/g, '').replace(/\s+/g, ' ').trim();
const capital = (text: string): string => (/^[a-z]+(?=[\s,]|$)/.test(text) ? text.charAt(0).toUpperCase() + text.slice(1) : text);

function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), max / 2)).trimEnd()}…`;
}

function sentences(text: string): string[] {
  return text
    // "The server charges each one, so I'll add a key" says a finding and a plan in one breath.
    .replace(/[,;]\s+(?:so|and)\s+(?=(?:now\s+)?(?:i['’]ll|let me|i['’]m (?:going|about) to)\s)/gi, '. ')
    .split(/(?<=[.!?…:])\s+(?=[\p{Lu}\d“"'(])/u)
    .map((part) => part.trim())
    .filter(Boolean);
}

function readDecision(text: string): Decision {
  const [first = '', ...rest] = sentences(plain(text));
  const reason = /^(.+?)(?:,?\s+because\s+|\s+[—–]\s+|\s+-\s+)(.+)$/i.exec(first);
  const title = capital((reason ? reason[1] : first).replace(/[.:\s]+$/, ''));
  const why = [reason ? capital(reason[2]) : '', ...rest].filter(Boolean).join(' ');
  return { title, why };
}

export function readNote(text: string): AgentNote {
  const decisions: Decision[] = [];
  const kept: string[] = [];
  let decision: string[] | null = null;
  const settle = () => { if (decision) decisions.push(readDecision(decision.join(' '))); decision = null; };
  for (const line of String(text ?? '').split('\n')) {
    const match = DECISION.exec(line);
    if (match) { settle(); decision = [match[1]]; continue; }
    if (decision && line.trim() && !BLOCK.test(line)) { decision.push(line.trim()); continue; }
    settle();
    kept.push(line);
  }
  settle();

  const prose: string[] = [];
  let blocks = false;
  for (const line of kept) {
    if (!line.trim()) continue;
    // Only the words before a list, table or code can be a heading.
    if (BLOCK.test(line) && !/^\s*#{1,6}\s/.test(line)) { blocks = true; break; }
    prose.push(line.replace(/^\s*#{1,6}\s+/, ''));
  }
  const said = sentences(plain(prose.join(' ')));
  let plan = -1;
  said.forEach((sentence, index) => { if (INTENT.test(sentence) || GERUND.test(sentence)) plan = index; });
  const tidy = (sentence: string) => capital(sentence.replace(/[.:…!\s]+$/, ''));
  if (plan === -1) {
    const all = said.join(' ');
    const finding = ENGLISH.test(all);
    const [first = '', ...rest] = said;
    return finding
      ? { title: '', found: clip(all, FOUND_MAX), decisions, more: blocks || all.length > FOUND_MAX }
      : { title: clip(tidy(first), TITLE_MAX), found: '', decisions, more: blocks || rest.length > 0 || first.length > TITLE_MAX };
  }
  const title = tidy(said[plan].replace(INTENT, '').replace(new RegExp(`^${FILLER}`, 'i'), ''));
  const found = said.slice(0, plan).join(' ');
  return {
    title: clip(title, TITLE_MAX),
    found: clip(found, FOUND_MAX),
    decisions,
    more: blocks || plan < said.length - 1 || title.length > TITLE_MAX || found.length > FOUND_MAX,
  };
}

/** The note without its `Decision:` lines, for one shown as plain text next to the decision it made. */
export function withoutDecisions(text: string): string {
  let inDecision = false;
  return text.split('\n').filter((line) => {
    if (DECISION.test(line)) { inDecision = true; return false; }
    if (inDecision && line.trim() && !BLOCK.test(line)) return false;
    inDecision = false;
    return true;
  }).join('\n').trim();
}
