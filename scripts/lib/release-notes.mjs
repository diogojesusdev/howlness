/**
 * Pure parts of the AI release notes (`scripts/release-notes.mjs`): picking the previous release tag, shaping the
 * commit list for the prompt, reading the model's answer, the deterministic fallback when the model cannot be used,
 * and the GitHub release arguments. No I/O here, so the rules are unit-tested (`release-notes.test.mjs`).
 */

export const REPO = 'diogojesusdev/howlness';
/** DeepSeek's chat completions endpoint (OpenAI-compatible), the same API and key the app's DeepSeek backend uses. */
export const API_URL = 'https://api.deepseek.com/chat/completions';
/** The pinned default model; override with the RELEASE_NOTES_MODEL repository variable or --model. */
export const DEFAULT_MODEL = 'deepseek-flash';
/** How many commits of a range go to the model; the newest are kept. */
export const MAX_COMMITS = 150;
/** Output budget of one call. deepseek-flash reasons before it writes, and on a long range that reasoning takes thousands of tokens: at 1500 the notes came back empty for the oldest and biggest ranges, so the budget leaves room for both. */
export const MAX_TOKENS = 8000;
/** Longest notes kept from the model (markdown characters). */
export const MAX_NOTES = 12000;

export const RELEASE_TAG = /^v(\d+)\.(\d+)\.(\d+)$/;

/** Dotted versions compared part by part; a leading v is ignored. */
export function compareVersions(a, b) {
  const parts = (value) => String(value).replace(/^v/, '').split('.').map((part) => parseInt(part, 10) || 0);
  const [left, right] = [parts(a), parts(b)];
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const diff = (left[index] ?? 0) - (right[index] ?? 0);
    if (diff) return diff;
  }
  return 0;
}

/** The release tags (vX.Y.Z) among `tags`, oldest first. */
export function releaseTags(tags) {
  return [...new Set(tags.filter((tag) => RELEASE_TAG.test(tag)))].sort(compareVersions);
}

/**
 * The tag just before `tag`: the highest release tag lower than it, or null for the oldest release (whose notes cover
 * its whole history up to it).
 */
export function previousRelease(tags, tag) {
  let best = null;
  for (const candidate of releaseTags(tags)) {
    if (compareVersions(candidate, tag) >= 0) continue;
    if (!best || compareVersions(candidate, best) > 0) best = candidate;
  }
  return best;
}

/** The tags one backfill covers, oldest to newest, optionally bounded by `from` and `to` (both inclusive). */
export function backfillTags(tags, from = null, to = null) {
  return releaseTags(tags).filter((tag) => (!from || compareVersions(tag, from) >= 0) && (!to || compareVersions(tag, to) <= 0));
}

/** The newest `limit` commits of a range, and how many older ones were left out. */
export function capCommits(commits, limit = MAX_COMMITS) {
  if (commits.length <= limit) return { commits, dropped: 0 };
  return { commits: commits.slice(0, limit), dropped: commits.length - limit };
}

/** One commit as the prompt reads it: the subject, with the first lines of its body indented under it. */
export function formatCommit(commit) {
  const body = String(commit.body ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 4);
  return `- ${commit.subject}${body.length ? `\n  ${body.join('\n  ')}` : ''}`;
}

const SYSTEM = [
  'You write the GitHub release notes of howlness, a desktop app for running coding agents on your workspaces:',
  'sessions on repos and folders, OpenSpec changes and their workflow (Propose, Review, Apply, Sync, Archive), MCP',
  'servers, skills, agents and extensions. You write for the people who use the app, not for its developers.',
].join(' ');

/** The chat messages for the model: howlness's context, the style rules and the commits of the range. */
export function buildMessages({ tag, previous, commits, dropped = 0, diffStat = '' }) {
  const lines = [
    `Write the release notes for howlness ${tag}${previous ? ` (changes since ${previous})` : ' (the first release)'}.`,
    '',
    'Format: a short plain summary sentence, then the sections that have items among "## What\'s new", "## Improved"',
    'and "## Fixed". One short bullet per change, in the words a user of the app understands: say what they can now',
    'do or what stopped going wrong. No file paths, no internal names or symbols, no commit hashes, no dates, no',
    'guessing at features the commits do not show, and no "Full Changelog" line (it is added for you). Keep it under',
    '250 words. Output only the markdown of the notes.',
    '',
    `Commits (${commits.length}${dropped ? ` newest of ${commits.length + dropped}` : ''}):`,
    ...(commits.length ? commits.map(formatCommit) : ['- (no commit messages in this range)']),
  ];
  if (diffStat) lines.push('', 'Files changed (context only, do not list them):', diffStat);
  return [
    { role: 'system', content: SYSTEM },
    { role: 'user', content: lines.join('\n') },
  ];
}

/** The request body of the DeepSeek chat completions call. */
export function buildBody({ model, messages }) {
  return { model, messages, stream: false, temperature: 0.3, max_tokens: MAX_TOKENS };
}

/**
 * The notes from the model's answer text: trimmed, one surrounding markdown code fence removed if the model wrapped
 * it, any "Full Changelog" line dropped (it is added once, correctly), and capped at MAX_NOTES. Null when the answer
 * carries nothing usable, so the caller falls back to the commit list.
 */
export function parseNotes(content) {
  if (typeof content !== 'string') return null;
  let text = content.replace(/\r\n/g, '\n').trim();
  if (!text) return null;
  const fence = /^```[a-zA-Z0-9_-]*[ \t]*\n([\s\S]*?)\n```$/.exec(text);
  if (fence) text = fence[1].trim();
  text = text
    .split('\n')
    .filter((line) => !/^\s*\*\*Full Changelog\*\*\s*:/i.test(line))
    .join('\n')
    .trim();
  if (!text || !/[A-Za-z]{3}/.test(text)) return null;
  if (text.length > MAX_NOTES) text = `${text.slice(0, MAX_NOTES).trimEnd()}\n…`;
  return text;
}

/** The content of a DeepSeek chat completions response (choices[0].message.content), or null. */
export function deepSeekContent(payload) {
  const content = payload?.choices?.[0]?.message?.content;
  return typeof content === 'string' ? content : null;
}

/** One line of why a DeepSeek call failed (the API's error message when it sent one). */
export function deepSeekError(payload, status = 0) {
  const message = payload?.error?.message ?? payload?.message ?? payload?.error;
  if (typeof message === 'string' && message.trim()) return message.trim().slice(0, 300);
  return status ? `DeepSeek answered ${status}` : 'DeepSeek gave no usable answer';
}

/** Where the release links its full changelog: the compare view when there is a previous release, else the tag. */
export function compareUrl(previous, tag) {
  return previous
    ? `https://github.com/${REPO}/compare/${previous}...${tag}`
    : `https://github.com/${REPO}/releases/tag/${tag}`;
}

export const changelogLine = (previous, tag) => `**Full Changelog**: ${compareUrl(previous, tag)}`;

const PREFIX = /^(feat|feature|fix|perf|chore|docs|refactor|test|style|build|ci|revert)(\([^)]*\))?!?:?\s*/i;

/** Which fallback section a commit subject belongs to: fixes under Fixed, features under What's new, the rest Improved. */
export function fallbackGroup(subject) {
  if (/^fix(\(|!?:|\s|$)/i.test(subject) || /^revert\b/i.test(subject)) return 'Fixed';
  if (/^(feat|feature)(\(|!?:|\s|$)/i.test(subject) || /^(add|new)\b/i.test(subject.replace(PREFIX, ''))) return "What's new";
  return 'Improved';
}

/**
 * The deterministic notes used when the model cannot be called (no key, offline, a failed or unusable answer): the
 * commit subjects grouped into the same sections, cleaned of their conventional-commit prefixes, plus the changelog
 * line. A release is never blocked by the notes.
 */
export function fallbackNotes({ tag, previous, commits }) {
  const groups = { "What's new": [], Improved: [], Fixed: [] };
  for (const commit of commits) {
    const subject = String(commit.subject ?? '').trim();
    if (!subject) continue;
    const cleaned = subject.replace(PREFIX, '').trim();
    const line = cleaned ? cleaned.charAt(0).toUpperCase() + cleaned.slice(1) : subject;
    groups[fallbackGroup(subject)].push(`- ${line}`);
  }
  const sections = Object.entries(groups).filter(([, items]) => items.length > 0);
  const lines = [];
  if (sections.length === 0) lines.push(`Release ${tag}.`, '', '## Changes', '- No commit messages in this range.');
  for (const [heading, items] of sections) {
    lines.push(`## ${heading}`, ...items.slice(0, 60), '');
  }
  lines.push(changelogLine(previous, tag));
  return lines.join('\n').trim();
}

/** The final notes: the model's text (cleaned) when there is one, else the fallback, always ending with the link. */
export function composeNotes({ tag, previous, commits, ai = null }) {
  const cleaned = parseNotes(ai);
  const body = cleaned ?? fallbackNotes({ tag, previous, commits });
  return `${body.trim()}\n\n${changelogLine(previous, tag)}`;
}

export const releaseTitle = (tag) => `howlness ${tag}`;

/** The `gh release create` / `gh release edit` arguments that publish `notesFile` as the release of `tag`. */
export function ghReleaseArgs({ tag, notesFile, edit = false }) {
  const common = ['--repo', REPO, '--title', releaseTitle(tag), '--notes-file', notesFile];
  return edit
    ? ['release', 'edit', tag, ...common]
    : ['release', 'create', tag, ...common, '--verify-tag'];
}

/** The release URL from `gh release create`/`edit` output (its last URL line), or null. */
export function releaseUrl(stdout) {
  const urls = String(stdout ?? '').split('\n').map((line) => line.trim()).filter((line) => /^https:\/\/github\.com\//.test(line));
  return urls.at(-1) ?? null;
}
