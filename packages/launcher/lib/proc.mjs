import { spawn, spawnSync } from 'node:child_process';

/** Kills a process and everything it started. */
export function killTree(child) {
  if (child.pid === undefined) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    return;
  }
  try {
    child.kill('SIGKILL');
  } catch {
    // already gone
  }
}

const TAIL = 32 * 1024;
const keepTail = (text, chunk) => (text + chunk).slice(-TAIL);

/**
 * Runs a program (never through a shell string) and resolves with its exit code and the tail of its output.
 * `inherit` shows the output to the user instead, for the first install where a download takes a while.
 */
export function run(command, args, { cwd, env, timeoutMs = 0, inherit = false, shell = false } = {}) {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let settled = false;
    let child;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code: null, stdout, stderr, timedOut, ...result });
    };
    let timer;
    try {
      child = spawn(command, args, { cwd, env, stdio: inherit ? ['ignore', 'inherit', 'inherit'] : ['ignore', 'pipe', 'pipe'], windowsHide: true, shell });
    } catch (error) {
      resolve({ code: null, stdout, stderr, timedOut, error: error.message });
      return;
    }
    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        timedOut = true;
        killTree(child);
      }, timeoutMs);
    }
    child.stdout?.on('data', (chunk) => { stdout = keepTail(stdout, String(chunk)); });
    child.stderr?.on('data', (chunk) => { stderr = keepTail(stderr, String(chunk)); });
    child.on('error', (error) => finish({ error: error.message }));
    child.on('close', (code) => finish({ code }));
  });
}

/** The last few non-empty lines of a result, for an error message. */
export function outputTail(result, lines = 8) {
  return `${result.error ?? ''}\n${result.stderr}\n${result.stdout}`.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).slice(-lines).join('\n');
}
