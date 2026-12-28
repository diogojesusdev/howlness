import type { MessageSender, TimelineItem } from '@howlness/protocol';
import { toolSessions } from './related';
import { isQuietReply } from './notifications';

/**
 * What sessions say to each other, for the session log (ADR-0068): a message this session sent is one entry with the
 * answer that came back, and one it received reads the same way. The words the agents read around a message (who sent
 * it, how to answer) stay out of the line.
 */
type ToolItem = Extract<TimelineItem, { kind: 'tool' }>;
export type TalkKind = 'message' | 'start' | 'answer';

const TALK = /(?:^|__|-)(start_session|message_session|message_change_master|message_workspace_master|answer_question)$/;

/** A message that went out. One that was refused is an ordinary failed step. */
export function talkKind(item: TimelineItem): TalkKind | null {
  if (item.kind !== 'tool' || !item.ok || /^(?:Not |Could not )/.test(item.resultText ?? '')) return null;
  const name = TALK.exec(item.name)?.[1];
  return !name ? null : name === 'start_session' ? 'start' : name === 'answer_question' ? 'answer' : 'message';
}

export interface TalkOut {
  kind: TalkKind;
  /** The session it went to; '' when the call does not say. */
  to: string;
  /** Who that is when there is no session to look up. */
  toName: string;
  text: string;
  /** This session hears back by itself, so no answer yet means it is waiting. */
  hearsBack: boolean;
}

const HEARS_BACK = /last message arrives|you get its last message/;

export function talkOut(item: ToolItem): TalkOut {
  const args = (item.args && typeof item.args === 'object' ? item.args : {}) as Record<string, unknown>;
  const text = [args.text, args.prompt, args.answer].find((value): value is string => typeof value === 'string') ?? '';
  const raw = String(args.session_id ?? '');
  const to = toolSessions(item)?.ids[0] ?? raw.match(/session\/([\w-]+)/)?.[1] ?? raw;
  const change = typeof args.change === 'string' ? args.change : '';
  return {
    kind: talkKind(item) ?? 'message',
    to,
    toName: typeof args.title === 'string' && args.title.trim() ? args.title.trim()
      : /message_workspace_master$/.test(item.name) ? 'Workspace Master' : change ? `Change Master of ${change}` : 'another session',
    text: text.trim(),
    hearsBack: HEARS_BACK.test(item.resultText ?? ''),
  };
}

/** The words of the other session inside a report the app wrote about it. */
export function quotedMessage(text: string): string {
  const at = text.indexOf('Its last message:\n');
  if (at === -1) return '';
  const lines: string[] = [];
  for (const line of text.slice(at).split('\n').slice(1)) {
    if (!line.startsWith('>')) break;
    lines.push(line.replace(/^> ?/, ''));
  }
  const said = lines.join('\n').trim();
  return said === '(it wrote no final message)' || isQuietReply(said) ? '' : said;
}

export interface TalkAnswer { text: string; at: string }

/** The first thing each session said after this one wrote to it, by the id of the call that wrote. */
export function talkAnswers(items: readonly TimelineItem[]): Map<string, TalkAnswer> {
  const answers = new Map<string, TalkAnswer>();
  /** The newest message to each session still without an answer. */
  const open = new Map<string, string>();
  for (const item of items) {
    if (item.kind === 'tool') {
      const kind = talkKind(item);
      if (kind) {
        const { to } = talkOut(item);
        if (to && kind !== 'answer') open.set(to, item.id);
        continue;
      }
      if (!/wait_for_session$/.test(item.name)) continue;
      const to = toolSessions(item)?.ids[0] ?? '';
      const call = open.get(to);
      const text = call ? quotedMessage(item.resultText ?? '') : '';
      if (!call || !text) continue;
      const start = Date.parse(item.at);
      answers.set(call, { text, at: Number.isFinite(start) ? new Date(start + (item.durationMs ?? 0)).toISOString() : item.at });
      open.delete(to);
      continue;
    }
    if (item.kind !== 'user' || !item.sender || item.sender.commandId) continue;
    const call = open.get(item.sender.sessionId);
    const text = call ? (item.from === 'app' ? quotedMessage(item.text) : item.text.trim()) : '';
    if (!call || !text) continue;
    answers.set(call, { text, at: item.at });
    open.delete(item.sender.sessionId);
  }
  return answers;
}

export type NewsKind = 'finished' | 'question' | 'waits' | 'stopped' | 'interrupted' | 'failed' | 'news';

/** What an app notification says happened, from its first line: the app wrote it, so its words are known. */
export function newsKind(text: string): NewsKind {
  const line = text.split('\n')[0]!;
  // Titles are quoted and may hold any of these words.
  const said = line.replace(/"[^"]*"/, '');
  if (/asks you to decide/.test(said)) return 'question';
  if (/waits for the user/.test(said)) return 'waits';
  if (/finished (?:its turn|with exit code 0)/.test(said)) return 'finished';
  if (/was interrupted|howlness closed/.test(said)) return 'interrupted';
  if (/was stopped by/.test(said)) return 'stopped';
  if (/ failed\b/.test(said)) return 'failed';
  return 'news';
}

const VERB: Record<NewsKind, string> = {
  finished: 'finished', question: 'asks this session to decide', waits: 'waits for your answer', stopped: 'was stopped', interrupted: 'was interrupted',
  failed: 'failed', news: 'sent word',
};

/** What follows the names in the line of one or more notifications that belong together. */
export function newsVerb(texts: readonly string[]): string {
  const kinds = new Set(texts.map(newsKind));
  const [only] = kinds;
  return kinds.size === 1 && only ? (texts.length > 1 && only === 'question' ? 'ask this session to decide' : VERB[only]) : 'sent word';
}

/** What the other session said in a notification: its last message, or the question it asks. */
export function newsText(text: string): string {
  if (newsKind(text) === 'question') return /^Question [^:\n]*:\s*([\s\S]*?)(?:\n\n|$)/m.exec(text)?.[1]?.trim() ?? '';
  return quotedMessage(text);
}

/** The senders by what they are: a background command of this session is not another session. */
export const isCommand = (sender: MessageSender): boolean => !!sender.commandId;
