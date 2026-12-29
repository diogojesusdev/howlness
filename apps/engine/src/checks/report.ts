import type { CheckFinding, CheckSeverity, CheckStatus } from '@howlness/protocol';

/** What one check's answer says, read from the block `CHECK_ANSWER_FORMAT` asks for. */
export interface CheckAnswer {
  status: CheckStatus;
  summary: string;
  verdict: string | null;
  findings: CheckFinding[];
  notVerified: string;
}

const SEVERITY: Record<string, CheckSeverity> = {
  critical: 'high', blocker: 'high', high: 'high', major: 'medium', medium: 'medium', moderate: 'medium',
  minor: 'low', low: 'low', nit: 'low', info: 'low', trivial: 'low',
};
const LABEL = (name: string) => new RegExp(`^\\s*(?:[*_>#-]+\\s*)?\\**${name}\\**\\s*:\\**\\s*(.*)$`, 'i');
const STATUS_LINE = LABEL('status');
const STATUS_WORD = /\b(pass|findings?|fail)/i;
/** `PASS | FINDINGS | FAIL`: the format's own line repeated, which says nothing about the code. */
const STATUS_CHOICES = /\bpass\s*\|\s*findings?\s*\|\s*fail/i;
const SUMMARY_LINE = LABEL('summary');
const VERDICT_LINE = LABEL('verdict');
const NOT_VERIFIED_LINE = LABEL('not verified');
const FINDING_LINE = /^\s*(?:[-*•]|\d+[.)])\s+\**\[\s*(critical|blocker|high|major|medium|moderate|minor|low|nit|info|trivial)\s*\]\**\s*(.+)$/i;
/** `path:line`, `path:10-12`, `path#L10` or a bare path: what a finding's first part looks like when it is a place. */
const LOCATION = /^`?[\w@~./\\-]+\.[\w]+(?:[:#]L?\d+(?:[-–]\d+)?)?`?$|^`?[\w@~./\\-]+[:#]L?\d+(?:[-–]\d+)?`?$/;

const clean = (text: string): string => text.replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();

/** One finding line's text (after the severity) split into place, problem and fix. */
function splitFinding(rest: string): Omit<CheckFinding, 'severity'> {
  const parts = rest.split(/\s+[—–]\s+|\s+--\s+|\s+-\s+(?=fix:)/i).map((part) => part.trim()).filter(Boolean);
  let location = '';
  if (parts.length > 1 && LOCATION.test(parts[0]!)) location = parts.shift()!.replace(/`/g, '');
  else {
    // `src/a.ts:12: problem` without a dash after the place.
    const lead = /^`?([\w@~./\\-]+(?:\.\w+)?[:#]L?\d+(?:[-–]\d+)?)`?:?\s+(.+)$/.exec(parts[0] ?? '');
    if (lead) {
      location = lead[1]!;
      parts[0] = lead[2]!;
    }
  }
  const fixIndex = parts.findIndex((part) => /^fix:/i.test(part));
  const fix = fixIndex >= 0 ? parts.splice(fixIndex).join(' — ').replace(/^fix:\s*/i, '') : '';
  const problem = parts.join(' — ');
  return { location: clean(location), problem: clean(problem), fix: clean(fix) };
}

/**
 * A check's answer read back. The block is looked for from the last STATUS line on, so a check that echoed the format
 * earlier is read from its real answer; finding lines anywhere count when there is no FINDINGS list after it. An answer
 * with no status line is `unknown` unless it lists findings.
 */
export function parseCheckAnswer(text: string): CheckAnswer {
  const lines = String(text ?? '').split(/\r?\n/);
  let start = -1;
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const found = STATUS_LINE.exec(lines[index]!);
    if (found && STATUS_WORD.test(found[1]!) && !STATUS_CHOICES.test(found[1]!)) {
      start = index;
      break;
    }
  }
  const block = start >= 0 ? lines.slice(start) : lines;
  // The first status word is the answer; the rest of the line is prose (`PASS (0 failed tests)`, `PASS - no findings`).
  const word = start >= 0 ? STATUS_WORD.exec(STATUS_LINE.exec(lines[start]!)?.[1] ?? '')?.[1]?.toLowerCase() ?? '' : '';
  const pick = (pattern: RegExp, from: string[]) => {
    for (const line of from) {
      const found = pattern.exec(line);
      if (found?.[1] != null) return clean(found[1]);
    }
    return '';
  };
  const findingsIn = (from: string[]) => from.flatMap((line): CheckFinding[] => {
    const found = FINDING_LINE.exec(line);
    if (!found) return [];
    const parts = splitFinding(found[2]!);
    return parts.problem ? [{ severity: SEVERITY[found[1]!.toLowerCase()] ?? 'low', ...parts }] : [];
  });
  let findings = findingsIn(block);
  if (!findings.length && start >= 0) findings = findingsIn(lines.slice(0, start));
  let status: CheckStatus = word === 'fail' ? 'fail' : word.startsWith('finding') ? 'findings' : word === 'pass' ? 'pass' : 'unknown';
  // The status a check wrote and what it listed disagree: the list wins, it is what the fixer acts on.
  if ((status === 'pass' || status === 'unknown') && findings.length) status = 'findings';
  const notVerified = pick(NOT_VERIFIED_LINE, block);
  const verdict = pick(VERDICT_LINE, block).match(/\b(APPROVE_WITH_CHANGES|APPROVE|REVISE|REQUEST_CHANGES)\b/i)?.[1]?.toUpperCase() ?? null;
  return {
    status,
    summary: pick(SUMMARY_LINE, block),
    verdict,
    findings,
    notVerified: /^(nothing|none|n\/a|-)\.?$/i.test(notVerified) ? '' : notVerified,
  };
}
