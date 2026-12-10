import type { AppTarget } from './types.js';
import { readReport, runDirOf } from '../runs.js';

/**
 * Where an agent should point its test browser when it does not say.
 *
 * Order: the URL the Run session recorded for this scope, the ports it recorded,
 * then the usual dev-server ports. The probe only accepts a page that looks like
 * an app (HTML), so an unrelated service on one of those ports is ignored.
 */
const COMMON_PORTS = [3000, 3001, 4200, 4173, 4321, 5173, 5174, 8000, 8080, 8888];

/** Never auto-open howlness's own dev server. */
const NEVER_OPEN = new Set(['1420', '56441']);

const PROBE_TIMEOUT_MS = 1200;

export interface ResolveOptions {
  /** Explicit URL from the tool call. */
  url?: string;
  /** Path appended to the resolved base URL (`/invoices`). */
  path?: string;
  scopeId: string;
  /** How long to wait for a server that is still booting. */
  waitMs?: number;
}

export interface ProbeResult {
  ok: boolean;
  status: number;
  contentType: string;
  title?: string;
}

export function normalizeUrlUrl(raw: string, base?: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  if (value.startsWith('/')) {
    if (!base) return null;
    try {
      return new URL(value, base).toString();
    } catch {
      return null;
    }
  }
  if (/^[a-z]+:\/\//i.test(value)) {
    try {
      const url = new URL(value);
      return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : null;
    } catch {
      return null;
    }
  }
  if (value.startsWith('localhost') || value.startsWith('127.0.0.1')) return normalizeUrlUrl(`http://${value}`);
  // A bare path such as `invoices` is not a URL we can invent a host for.
  return null;
}

export async function probe(url: string, timeoutMs = PROBE_TIMEOUT_MS): Promise<ProbeResult> {
  try {
    const response = await fetch(url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
      headers: { accept: 'text/html,application/xhtml+xml' },
    });
    const contentType = response.headers.get('content-type') ?? '';
    let title: string | undefined;
    if (contentType.includes('text/html')) {
      const body = (await response.text()).slice(0, 20_000);
      title = /<title[^>]*>([\s\S]{0,200}?)<\/title>/i.exec(body)?.[1]?.trim();
    }
    return { ok: response.ok, status: response.status, contentType, title };
  } catch (error) {
    return { ok: false, status: 0, contentType: '', title: undefined };
  }
}

const looksLikeApp = (result: ProbeResult): boolean => result.status >= 200 && result.status < 500 && result.contentType.includes('text/html');

function reportCandidates(scopeId: string): { urls: string[]; note: string | null } {
  const report = readReport(runDirOf(scopeId));
  if (!report) return { urls: [], note: null };
  const urls: string[] = [];
  if (report.url) urls.push(report.url);
  for (const port of report.ports) {
    if (NEVER_OPEN.has(String(port))) continue;
    urls.push(`http://127.0.0.1:${port}/`);
  }
  return { urls, note: report.url ? `the app Howlness started (${report.url})` : null };
}

/**
 * Resolve the base URL and wait for it to answer. Throws an actionable error when
 * nothing is listening: the model must know to start the app instead of guessing.
 */
export async function resolveAppTarget(options: ResolveOptions): Promise<AppTarget & { title?: string; status: number }> {
  const waitMs = Math.max(0, Math.min(options.waitMs ?? 15_000, 120_000));

  if (options.url) {
    const absolute = normalizeUrlUrl(options.url, undefined);
    if (!absolute) throw new Error(`"${options.url}" is not an http(s) URL. Pass an absolute URL such as http://localhost:5173.`);
    const target = options.path ? normalizeUrlUrl(options.path, absolute) ?? absolute : absolute;
    const ready = await waitFor(target, waitMs);
    if (!ready) throw notListening(target, 'you passed it explicitly');
    return { url: target, source: 'argument', status: ready.status, title: ready.title };
  }

  const fromReport = reportCandidates(options.scopeId);
  const reportUrl = fromReport.urls[0] ? await waitForAny(fromReport.urls, Math.min(waitMs, 5_000)) : null;
  if (reportUrl) {
    const target = options.path ? normalizeUrlUrl(options.path, reportUrl.url) ?? reportUrl.url : reportUrl.url;
    const ready = target === reportUrl.url ? reportUrl.result : await waitFor(target, Math.min(waitMs, 8_000));
    if (ready) return { url: target, source: 'run-report', status: ready.status, title: ready.title };
  }

  const candidates = COMMON_PORTS.filter((port) => !NEVER_OPEN.has(String(port))).map((port) => `http://127.0.0.1:${port}/`);
  const probed = await probeUniqueApp(candidates, Math.min(waitMs, 6_000));
  if (probed.url) {
    const target = options.path ? normalizeUrlUrl(options.path, probed.url) ?? probed.url : probed.url;
    return {
      url: target,
      source: 'probe',
      status: probed.result!.status,
      title: probed.result!.title,
      note: `Nothing was recorded for this folder, so I used the dev server on port ${new URL(probed.url).port}.`,
    };
  }
  if (probed.ambiguous.length) {
    // Several apps are running: guessing would verify the wrong one.
    throw new Error(
      `Several dev servers answered: ${probed.ambiguous.join(', ')}.\n`
      + 'Pass the one that belongs to this project: ui_open({ url: "http://localhost:<port>" }).',
    );
  }

  throw new Error(
    'No app is answering, so there is nothing to test yet.\n'
    + `- Start it first (the Run button keeps it running), or start its dev server with the bash tool, then call ui_open again.\n`
    + `- Or pass the exact address: ui_open({ url: "http://localhost:3000" }).\n`
    + `- Checked: ${[...fromReport.urls, ...candidates].join(', ')}.`,
  );
}

function notListening(url: string, why: string): Error {
  return new Error(
    `Nothing is listening at ${url} (${why}).\n`
    + 'Start the app (Run button or its dev server in bash), wait for it to print that it is ready, then call ui_open again.',
  );
}

async function waitFor(url: string, timeoutMs: number): Promise<ProbeResult | null> {
  const deadline = Date.now() + timeoutMs;
  let last: ProbeResult | null = null;
  for (;;) {
    last = await probe(url);
    if (last.status > 0) return last;
    if (Date.now() >= deadline) return null;
    await sleep(350);
  }
}

async function waitForAny(urls: string[], timeoutMs: number): Promise<{ url: string; result: ProbeResult } | null> {
  if (!urls.length) return null;
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const results = await Promise.all(urls.map(async (url) => ({ url, result: await probe(url) })));
    const found = results.find((entry) => looksLikeApp(entry.result));
    if (found) return found;
    if (Date.now() >= deadline) {
      // A port that answered but did not look like a page is still better than nothing.
      const partial = results.find((entry) => entry.result.status > 0);
      return partial ?? null;
    }
    await sleep(600);
  }
}

/**
 * Guess only when the guess is unambiguous: with several dev servers running
 * (one per worktree, for example) opening any of them could verify the wrong app.
 */
export async function probeUniqueApp(urls: string[], timeoutMs: number): Promise<{ url: string | null; result: ProbeResult | null; ambiguous: string[] }> {
  if (!urls.length) return { url: null, result: null, ambiguous: [] };
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const results = await Promise.all(urls.map(async (url) => ({ url, result: await probe(url) })));
    const apps = results.filter((entry) => looksLikeApp(entry.result));
    if (apps.length === 1) return { url: apps[0]!.url, result: apps[0]!.result, ambiguous: [] };
    if (apps.length > 1) return { url: null, result: null, ambiguous: apps.map((entry) => entry.url) };
    if (Date.now() >= deadline) return { url: null, result: null, ambiguous: [] };
    await sleep(600);
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
