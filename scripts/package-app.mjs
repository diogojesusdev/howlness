/**
 * Builds the installer: engine bundle -> page -> shell -> electron-builder (NSIS on Windows).
 *   npm run package            (from the repository root)
 *   npm run package -- --dir   an unpacked app only, no installer (quick check)
 * The installer lands in apps/desktop/release.
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const desktop = path.join(root, 'apps', 'desktop');
const extra = process.argv.slice(2);
const run = (command, args, cwd = root) => execFileSync(command, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });

console.log('1/4 engine bundle');
run(process.execPath, [path.join(root, 'scripts', 'package-engine.mjs')]);
console.log('2/4 page');
run('npm', ['run', 'build', '-w', '@howlness/desktop']);
console.log('3/4 shell');
run(process.execPath, [path.join(root, 'scripts', 'build-electron.mjs')]);
console.log('4/4 installer');
const target = process.platform === 'win32' ? ['--win'] : [];
run('npx', ['electron-builder', ...target, '--publish', 'never', ...extra], desktop);
