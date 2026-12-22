/**
 * On macOS and Linux an app started from the Dock or a menu does not get the PATH the user's terminal has: what their
 * shell's rc files add (nvm, pyenv, their own folders) is only set by an interactive shell. The engine asks that shell
 * once at start-up, so agents, MCP servers and hooks find the same tools the user does.
 */
import { spawn } from 'node:child_process';

const MARK = '__howlness_path__';

/** The shell's folders first, in its order, then any the engine already had and the shell does not. */
export function mergePath(fromShell: string, current: string): string {
  return [...new Set([...fromShell.split(':'), ...current.split(':')].filter(Boolean))].join(':');
}

/** The PATH between the two marks; an rc file may print anything before and after them. */
export function pathBetweenMarks(output: string): string | null {
  const parts = output.split(MARK);
  return parts.length >= 3 ? parts[1] || null : null;
}

/** The PATH of an interactive login shell, or null when the shell fails, hangs or does not take these flags. */
export function readShellPath(shell: string, timeoutMs = 5_000): Promise<string | null> {
  return new Promise((resolve) => {
    let output = '';
    // Detached: an interactive shell takes over the terminal it finds, and must not take the one `npm run dev` is in.
    const child = spawn(shell, ['-ilc', `printf '${MARK}%s${MARK}' "$PATH"`], { detached: true, stdio: ['ignore', 'pipe', 'ignore'] });
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      child.stdout?.destroy();
      try {
        if (child.pid) process.kill(-child.pid, 'SIGKILL');
      } catch { /* already gone */ }
      resolve(pathBetweenMarks(output));
    };
    const timer = setTimeout(finish, timeoutMs);
    child.stdout?.setEncoding('utf8');
    // Resolved as soon as the answer is in: something an rc file starts in the background keeps the pipe open.
    child.stdout?.on('data', (chunk: string) => {
      output += chunk;
      if (pathBetweenMarks(output)) finish();
    });
    child.on('error', finish);
    child.on('close', finish);
  });
}

/** Gives this process (and so everything it starts) the user's shell PATH. Windows already passes it on. */
export async function adoptShellPath(env: NodeJS.ProcessEnv = process.env, platform: string = process.platform): Promise<void> {
  if (platform === 'win32') return;
  const found = await readShellPath(env.SHELL || (platform === 'darwin' ? '/bin/zsh' : '/bin/sh'));
  if (found) env.PATH = mergePath(found, env.PATH ?? '');
}
