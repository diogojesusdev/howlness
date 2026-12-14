/**
 * `npm run app` / `npm run app:mock`: Vite + the Electron window, with visible logs.
 *
 * Windows keeps scripts/dev-app.ps1 exactly as it was (its console, its "Press Enter to close"). macOS and Linux do the
 * same checks here: one dev loop per checkout, Node 22.19+, then scripts/dev-electron.mjs in this terminal.
 */
import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installNodeHint } from './lib/pinned-node.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fake = process.argv.slice(2).includes('--fake');
const MINIMUM = [22, 19, 0];

/** Exits with the child's code (or 1 when it was killed by a signal). */
const follow = (child) => {
  child.on('error', (error) => {
    console.error(`\nhowlness: ${error.message}\n`);
    process.exit(1);
  });
  child.on('exit', (code) => process.exit(code ?? 1));
};

/** True when `node` is at least 22.19 ("v22.19.0" style input). */
function newEnough(version) {
  const parts = version.replace(/^v/, '').split('.').map(Number);
  for (let index = 0; index < MINIMUM.length; index += 1) {
    if ((parts[index] ?? 0) !== MINIMUM[index]) return (parts[index] ?? 0) > MINIMUM[index];
  }
  return true;
}

/** Another `dev-electron.mjs` of this checkout already running (`ps` lists every process's command line). */
function alreadyRunning() {
  const result = spawnSync('ps', ['-ax', '-o', 'pid=,command='], { encoding: 'utf8' });
  if (result.status !== 0) return false;
  return result.stdout.split('\n').some((line) => {
    const [pid] = line.trim().split(/\s+/, 1);
    return Number(pid) !== process.pid && line.includes('dev-electron.mjs') && line.includes(root);
  });
}

if (process.platform === 'win32') {
  const script = path.join(root, 'scripts', 'dev-app.ps1');
  follow(spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, ...(fake ? ['-Fake'] : [])], { cwd: root, stdio: 'inherit' }));
} else {
  if (!newEnough(process.version)) {
    console.error(`\nhowlness needs Node.js ${MINIMUM.join('.')} or newer (this is ${process.version}). Install it with: ${installNodeHint()}\n`);
    process.exit(1);
  }
  if (alreadyRunning()) {
    console.log('howlness is already running — use its tray icon to show or restart it.');
    process.exit(0);
  }
  console.log('');
  console.log('  howlness — development harness');
  console.log(`  node    ${process.version}  (${process.execPath}) - launcher only; the engine uses Electron's Node`);
  if (fake) {
    console.log('  model   mock provider (no API calls)');
    console.log('          try a message with [tool] or [ask] to exercise approvals and questions');
  } else {
    console.log('  model   OpenRouter (key from Settings / OPENROUTER_API_KEY)');
  }
  console.log('  close the window to keep it in the tray; the tray menu has Restart harness and Quit.');
  console.log('');
  const env = { ...process.env, ...(fake ? { HOWLNESS_FAKE_MODEL: '1' } : {}) };
  follow(spawn(process.execPath, [path.join(root, 'scripts', 'dev-electron.mjs')], { cwd: root, env, stdio: 'inherit' }));
}
