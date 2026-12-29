/**
 * Parallel checks (ADR-0090): one Checks run starts each picked check as a read-only sub-agent, side by side, and folds
 * their answers into one Markdown report with a section per check. The report is the hand-off: a persona session reads
 * it, judges each finding and fixes only the relevant ones. These are the pieces the engine and the app share: the
 * built-in catalog, the old OpenSpec names that still arrive, and the report's format and parser.
 */

export type CheckSeverity = 'high' | 'medium' | 'low';
/**
 * What one check concluded. `pass`: nothing to fix; `findings`: something to fix; `fail`: the check could not be done
 * (the build does not start, a tool is missing); `unknown`: its answer had no status line; `error`/`stopped`: the
 * sub-agent failed or was stopped before it answered.
 */
export type CheckStatus = 'pass' | 'findings' | 'fail' | 'unknown' | 'error' | 'stopped';

export interface CheckCatalogEntry {
  /** Stable id (`code-security`), what `run_checks` takes. */
  id: string;
  /** What the user reads; for OpenSpec it is also the check stage's name. */
  name: string;
  icon: string;
  /** One line on what it looks at. */
  summary: string;
}

/** The checks every session can run, in the order a report lists them. */
export const BUILTIN_CHECKS: readonly CheckCatalogEntry[] = [
  { id: 'code-review', name: 'Code review', icon: '🔍', summary: 'Correctness, risks, missing tests and maintainability of the change, with a verdict.' },
  { id: 'code-quality', name: 'Code quality', icon: '✨', summary: 'Runs the linters, type checks, tests and static analysis and reports what fails. Fixes nothing.' },
  {
    id: 'code-security', name: 'Code security', icon: '🛡️',
    summary: 'OWASP risks: injection, broken authentication or authorization, secrets in code, SSRF, path traversal, unsafe deserialization, insecure configuration and vulnerable dependencies.',
  },
  { id: 'e2e-validation', name: 'E2E Validation', icon: '🧪', summary: 'Drives the product in a browser through the behaviour the change adds or fixes.' },
];

/** `Code security` → `code-security`; also the id of a custom check stage. */
export const checkIdOf = (name: string): string => name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'check';

/** The built-in check an id or a name stands for (any case), or null. */
export function builtinCheck(idOrName: string): CheckCatalogEntry | null {
  const key = checkIdOf(idOrName);
  return BUILTIN_CHECKS.find((check) => check.id === key) ?? null;
}

/**
 * Names an older window, a saved order or a script still sends: the merged "Code Review" of ADR-0086 (and its earlier
 * name) ran Code quality and then Code review; it now picks both checks of one parallel run.
 */
export const LEGACY_CHECK_NAMES: Readonly<Record<string, readonly string[]>> = {
  'Code Review': ['Code quality', 'Code review'],
  'Code review & quality': ['Code quality', 'Code review'],
};

/** `names` with each legacy name replaced by the checks it stands for, duplicates dropped, order kept. */
export function expandCheckNames(names: readonly string[]): string[] {
  const out: string[] = [];
  for (const name of names) {
    for (const item of LEGACY_CHECK_NAMES[name] ?? [name]) if (!out.includes(item)) out.push(item);
  }
  return out;
}

export interface CheckFinding {
  severity: CheckSeverity;
  /** `path:line`, or '' when the finding has no single place. */
  location: string;
  problem: string;
  /** The concrete fix the check proposes; '' when it gave none. */
  fix: string;
}

export interface CheckCounts {
  high: number;
  medium: number;
  low: number;
}

/** One check's part of a combined report. */
export interface CheckSection {
  id: string;
  name: string;
  icon: string;
  status: CheckStatus;
  counts: CheckCounts;
  summary: string;
  /** A review verdict, when the check gave one (`APPROVE`, `APPROVE_WITH_CHANGES`, `REVISE`). */
  verdict: string | null;
  findings: CheckFinding[];
  /** What the check says it could not verify. */
  notVerified: string;
  /** The section's Markdown as it stands in the report (heading excluded). */
  body: string;
}

export interface CombinedReport {
  title: string;
  sections: CheckSection[];
}

export const STATUS_LABEL: Readonly<Record<CheckStatus, string>> = {
  pass: 'Pass', findings: 'Findings', fail: 'Could not run', unknown: 'No status', error: 'Failed', stopped: 'Stopped',
};

export const countFindings = (findings: readonly CheckFinding[]): CheckCounts => ({
  high: findings.filter((item) => item.severity === 'high').length,
  medium: findings.filter((item) => item.severity === 'medium').length,
  low: findings.filter((item) => item.severity === 'low').length,
});

const SEVERITY_ORDER: Record<CheckSeverity, number> = { high: 0, medium: 1, low: 2 };
const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();

export interface CombinedReportInput {
  /** What was checked: a change name, a branch, "uncommitted changes". */
  label: string;
  /** Where the code stood: one line per repo (`howlness @ a1b2c3d + 2 uncommitted files, branch main`). */
  provenance: string[];
  at: string;
  sections: Array<Omit<CheckSection, 'body' | 'counts'> & { raw?: string }>;
}

/** One finding as a numbered report line. */
const findingLine = (finding: CheckFinding, index: number): string => {
  const where = finding.location ? ` \`${finding.location}\`` : '';
  const fix = finding.fix ? ` — fix: ${oneLine(finding.fix)}` : '';
  return `${index + 1}. **[${finding.severity}]**${where} — ${oneLine(finding.problem)}${fix}`;
};

/**
 * The combined report: a header with what was checked and where the code stood, a summary table, then one section per
 * check with its status, summary and findings by severity. Each section carries a hidden marker line, which is what
 * `parseCombinedReport` reads back, so a report stays machine-readable after a person edits its prose.
 */
export function formatCombinedReport(input: CombinedReportInput): string {
  const lines = [`# Checks: ${oneLine(input.label)}`, ''];
  if (input.provenance.length) lines.push(...input.provenance.map((item) => `- Checked ${item}`));
  lines.push(`- Run at ${input.at}`, '', '| Check | Status | High | Medium | Low |', '|---|---|---|---|---|');
  const sections = input.sections.map((section) => {
    const findings = [...section.findings].sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
    return { ...section, findings, counts: countFindings(findings) };
  });
  for (const section of sections) {
    lines.push(`| ${[section.icon, section.name].filter(Boolean).join(' ')} | ${STATUS_LABEL[section.status]} | ${section.counts.high} | ${section.counts.medium} | ${section.counts.low} |`);
  }
  for (const section of sections) {
    lines.push('', `## ${[section.icon, section.name].filter(Boolean).join(' ')}`);
    lines.push(`<!-- check:${section.id} status:${section.status} high:${section.counts.high} medium:${section.counts.medium} low:${section.counts.low} -->`, '');
    lines.push(`**Status:** ${STATUS_LABEL[section.status]}${section.verdict ? ` · VERDICT: ${section.verdict}` : ''}`, '');
    if (section.summary) lines.push(section.summary.trim(), '');
    if (section.findings.length) lines.push(...section.findings.map(findingLine), '');
    else if (section.raw?.trim() && (section.status === 'unknown' || section.status === 'fail' || section.status === 'error')) {
      // An answer the parser could not read is kept whole: a person or the fixer can still read it.
      lines.push('<details><summary>The check\'s own answer</summary>', '', section.raw.trim(), '', '</details>', '');
    } else if (section.status === 'pass') lines.push('No findings.', '');
    if (section.notVerified.trim()) lines.push(`**Not verified:** ${oneLine(section.notVerified)}`, '');
  }
  return `${lines.join('\n').replace(/\n{3,}/g, '\n\n').trim()}\n`;
}

const MARKER = /^<!--\s*check:([\w-]+)\s+status:(\w+)\s+high:(\d+)\s+medium:(\d+)\s+low:(\d+)\s*-->\s*$/m;
const FINDING = /^\d+\.\s+\*\*\[(high|medium|low)\]\*\*\s*(?:`([^`]*)`\s*)?—\s*(.*?)(?:\s+—\s+fix:\s*(.*))?$/;
const STATUSES = new Set<CheckStatus>(['pass', 'findings', 'fail', 'unknown', 'error', 'stopped']);

/** A combined report back into its sections; null when the text is not one (an older single-check document). */
export function parseCombinedReport(text: string): CombinedReport | null {
  const parts = text.split(/^## (?=[^\n]*\n<!--\s*check:)/m);
  // Only a heading with a marker starts a section: a check's own answer, kept whole in the report, has headings too.
  const title = /^#\s+(.+)$/m.exec(parts[0] ?? '')?.[1]?.replace(/^Checks:\s*/, '').trim() ?? '';
  const sections: CheckSection[] = [];
  for (const part of parts.slice(1)) {
    const marker = MARKER.exec(part);
    if (!marker) continue;
    const heading = part.slice(0, part.indexOf('\n') >= 0 ? part.indexOf('\n') : part.length).trim();
    const icon = /^((?:\p{Extended_Pictographic}|\uFE0F|\u200D)+)\s+/u.exec(heading)?.[1] ?? '';
    const name = icon ? heading.slice(icon.length).trim() : heading;
    const body = part.slice(part.indexOf(marker[0]) + marker[0].length).trim();
    const findings: CheckFinding[] = [];
    for (const line of body.split('\n')) {
      const found = FINDING.exec(line.trim());
      if (found) findings.push({ severity: found[1] as CheckSeverity, location: found[2] ?? '', problem: (found[3] ?? '').trim(), fix: (found[4] ?? '').trim() });
    }
    const status = STATUSES.has(marker[2] as CheckStatus) ? marker[2] as CheckStatus : 'unknown';
    const statusLine = /^\*\*Status:\*\*.*$/m.exec(body)?.[0] ?? '';
    const verdict = /VERDICT:\s*([A-Z_]+)/.exec(statusLine)?.[1] ?? null;
    const summary = body.split('\n\n').map((block) => block.trim())
      .find((block) => block && !block.startsWith('**Status:**') && !/^\d+\.\s/.test(block) && !block.startsWith('**Not verified:**') && !block.startsWith('<details>')) ?? '';
    const notVerified = /^\*\*Not verified:\*\*\s*(.*)$/m.exec(body)?.[1]?.trim() ?? '';
    sections.push({
      id: marker[1]!, name, icon, status,
      counts: { high: Number(marker[3]), medium: Number(marker[4]), low: Number(marker[5]) },
      summary: summary === 'No findings.' ? '' : summary, verdict, findings, notVerified, body,
    });
  }
  return sections.length ? { title, sections } : null;
}

/** The sections a hand-off offers by default: those with something to fix or that could not run. */
export const sectionsToFix = (report: CombinedReport): CheckSection[] =>
  report.sections.filter((section) => section.findings.length > 0 || section.status === 'findings' || section.status === 'fail');

/**
 * What a persona session is sent to act on a report: the picked categories only, each finding to be judged before it is
 * fixed. `where` says where the full report lives (a file path or an artifact link), so the session can read the rest.
 */
export function handoffPrompt(input: { report: CombinedReport; categories: readonly string[]; where?: string | null; label?: string | null }): string {
  const picked = input.report.sections.filter((section) => input.categories.includes(section.id));
  const label = input.label?.trim() || input.report.title || 'the code';
  const head = [
    `Act on the findings of a checks run on ${label}${input.where ? ` (full report: ${input.where})` : ''}.`,
    '',
    'For each finding below:',
    '1. Verify it against the real code first: read the file and line, and decide whether it is real, still present and in scope of this change.',
    '2. Skip false positives, findings already fixed, and nits outside this change\'s scope. Do not refactor around them.',
    '3. Fix the ones that are real and relevant, with the smallest correct change that follows the repo\'s conventions.',
    '4. Run the relevant tests, type checks and linters afterwards.',
    '5. Report per finding, by its number: fixed (with the file), skipped (with the reason) or needs the user (with the question).',
    'Do not commit or push unless you are asked to.',
  ];
  const body = picked.map((section) => {
    const items = section.findings.length
      ? section.findings.map(findingLine)
      : [section.summary || 'The check reported a problem without itemised findings: read its section of the full report.'];
    return [`## ${[section.icon, section.name].filter(Boolean).join(' ')} (${STATUS_LABEL[section.status].toLowerCase()})`, ...items].join('\n');
  });
  return [...head, '', ...body].join('\n').trim();
}
