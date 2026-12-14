import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ENGINE = `http://127.0.0.1:${process.env.E2E_ENGINE_PORT ?? '8796'}`;
const TOKEN = 'e2e-token';

async function put(url: string, body: unknown): Promise<void> {
  const response = await fetch(`${ENGINE}${url}`, {
    method: 'PUT',
    headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`PUT ${url} → ${response.status}: ${await response.text()}`);
}

/**
 * The code stages of a change (Apply, Code review, Code quality…) are refused until the change has picked the code repos
 * it touches (5024747). This sets up a plain folder next to the store as the store's one code repo and picks it for the
 * change, the way the Code row's picker would. `codeDir` picks an existing folder instead.
 */
export async function pickCodeRepo(scopeId: string, change: string, storeDir: string, codeDir?: string): Promise<string> {
  const dir = codeDir ?? `${storeDir}-code`;
  if (!codeDir && !fs.existsSync(path.join(dir, '.git'))) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'README.md'), '# code repo of the e2e store\n');
    // Its own git repo: a plain folder inside the howlness checkout would make Apply's Prepare add a worktree (and a
    // feat/<change> branch) to the howlness repo itself, which every other checkout then sees.
    const git = (args: string[]) => execFileSync('git', ['-C', dir, '-c', 'user.name=e2e', '-c', 'user.email=e2e@example.com', ...args], { stdio: 'pipe' });
    git(['init', '-q', '-b', 'main']);
    git(['add', '-A']);
    git(['commit', '-q', '-m', 'start']);
  }
  const repos = { repos: [{ kind: 'folder', path: dir }] };
  await put(`/api/scopes/${scopeId}/openspec/repos`, repos);
  await put(`/api/scopes/${scopeId}/openspec/changes/${encodeURIComponent(change)}/repos`, repos);
  return dir;
}

async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
  const response = await fetch(`${ENGINE}${url}`, {
    method,
    headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${url} → ${response.status}: ${text}`);
  return JSON.parse(text) as T;
}

type ChatItem = { kind: string; question?: { id: string; choices: Array<{ label: string }>; answeredAt?: string | null; dismissedAt?: string | null } };

/**
 * Runs Apply of a change to its end, so the Checks row shows (12d2e19: it waits for one finished Apply). The stage's
 * prompt says "ask me", so the mock model asks a question first: this answers it with its first choice.
 */
export async function finishApply(scopeId: string, change: string): Promise<string> {
  const { session } = await call<{ session: { id: string } }>('POST', `/api/scopes/${scopeId}/openspec/changes/${encodeURIComponent(change)}/stages/Apply`, {});
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    const { sessions } = await call<{ sessions: Array<{ id: string; state: string }> }>('GET', '/api/state');
    if (sessions.find((item) => item.id === session.id)?.state === 'idle') return session.id;
    const { items } = await call<{ items: ChatItem[] }>('GET', `/api/sessions/${session.id}/chat`);
    const open = items.find((item) => item.kind === 'question' && item.question && !item.question.answeredAt && !item.question.dismissedAt)?.question;
    if (open) await call('POST', `/api/sessions/${session.id}/answer`, { questionId: open.id, answer: open.choices[0]?.label ?? 'Go ahead' });
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`Apply of ${change} did not finish`);
}
