import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, afterEach, before, describe, it } from 'node:test';
import { main } from '../lib/cli.mjs';
import { asWindowedExe } from '../lib/gui-node.mjs';
import { appEntryDir } from '../lib/paths.mjs';
import { desktopEntry, execQuote, macInfoPlist, macLauncherScript, pngToIcns, shQuote, shortcutName, shortcutPath } from '../lib/shortcut.mjs';
import { appLog, cleanup, cleanupPacks, electronFiles, payloadFiles, readJson, startRegistry, testEnv } from './harness.mjs';

let registry;
before(async () => {
  registry = await startRegistry();
  await registry.publish('electron', '1.0.0', electronFiles());
  await registry.publish('howlness-app', '1.0.0', payloadFiles('1.0.0'));
  await registry.publish('howlness-app-copilot', '1.0.0', payloadFiles('1.0.0', { edition: 'copilot' }));
});
after(async () => {
  await registry.close();
  cleanup();
  cleanupPacks();
});
afterEach(() => {
  // Each test starts from "1.0.0 is the newest published version".
  for (const version of ['1.0.1', '1.0.2']) {
    registry.unpublish('howlness-app', version);
    registry.unpublish('howlness-app-copilot', version);
  }
});

/** Runs the launcher in-process against a home of its own; returns the output lines and the exit code. */
async function launcher(env, ...args) {
  const lines = [];
  const code = await main(args, { env, print: (line) => lines.push(line) });
  return { code, text: lines.join('\n') };
}
const state = (env) => readJson(path.join(env.HOWLNESS_HOME, 'state.json'));
const publish = (version, options) => registry.publish('howlness-app', version, payloadFiles(version, options));

describe('first run', () => {
  it('installs the newest version, starts it, and leaves a shortcut and a launcher copy behind', async () => {
    const env = testEnv(registry.url);
    const { code } = await launcher(env);
    assert.equal(code, 0);
    assert.equal(state(env).active, '1.0.0');
    assert.equal(state(env).nodePath, process.execPath);
    assert.deepEqual(appLog(env), ['check-boot 1.0.0', 'start 1.0.0 launcher=yes']);
    assert.ok(fs.existsSync(path.join(env.HOWLNESS_HOME, 'launcher', 'bin', 'howlness.mjs')));
    assert.ok(fs.existsSync(shortcutPath(env)));
    assert.ok(fs.existsSync(path.join(env.HOWLNESS_HOME, 'runtime', 'electron-1.0.0')));
  });

  it('says so, and installs nothing, when the registry cannot be reached', async () => {
    const env = testEnv('http://127.0.0.1:9');
    const { code, text } = await launcher(env);
    assert.equal(code, 1);
    assert.match(text, /Could not reach the npm registry/);
    assert.equal(state(env).active, null);
  });
});

describe('updates', () => {
  it('does nothing when already on the newest version', async () => {
    const env = testEnv(registry.url);
    await launcher(env);
    const { text } = await launcher(env, 'update', '--force');
    assert.match(text, /newest version/);
    assert.equal(state(env).pending, null);
  });

  it('downloads a newer version as pending and applies it at the next start', async () => {
    const env = testEnv(registry.url);
    await launcher(env);
    await publish('1.0.1');
    const { text } = await launcher(env, 'update', '--force');
    assert.match(text, /1\.0\.1 is downloaded/);
    assert.equal(state(env).active, '1.0.0');
    assert.equal(state(env).pending, '1.0.1');

    await launcher(env);
    assert.equal(state(env).active, '1.0.1');
    assert.equal(state(env).previous, '1.0.0');
    assert.equal(state(env).pending, null);
    assert.equal(appLog(env).at(-1), 'start 1.0.1 launcher=yes');
  });

  it('keeps only the last two versions', async () => {
    const env = testEnv(registry.url);
    await launcher(env);
    await publish('1.0.1');
    await launcher(env, 'update', '--force');
    await launcher(env);
    await publish('1.0.2');
    await launcher(env, 'update', '--force');
    await launcher(env);
    assert.deepEqual(fs.readdirSync(path.join(env.HOWLNESS_HOME, 'app')).sort(), ['1.0.1', '1.0.2']);
  });

  it('checks at most once per interval unless forced', async () => {
    const env = testEnv(registry.url);
    await launcher(env);
    await launcher(env, 'update', '--force');
    await publish('1.0.1');
    const { text } = await launcher(env, 'update');
    assert.match(text, /use --force/);
    assert.equal(state(env).pending, null);
  });

  it('runs the installed version when the registry is unreachable', async () => {
    const env = testEnv(registry.url);
    await launcher(env);
    const offline = { ...env, HOWLNESS_REGISTRY: 'http://127.0.0.1:9' };
    const { text } = await launcher(offline, 'update', '--force');
    assert.match(text, /Could not reach the npm registry/);
    const started = await launcher(offline);
    assert.equal(started.code, 0);
    assert.equal(appLog(env).at(-1), 'start 1.0.0 launcher=yes');
  });

  it('refuses a version whose boot check fails, keeps the old one, and does not retry it', async () => {
    const env = testEnv(registry.url);
    await launcher(env);
    await publish('1.0.1', { checkBoot: 'fail' });
    const first = await launcher(env, 'update', '--force');
    assert.equal(first.code, 1);
    assert.match(first.text, /did not pass its boot check/);
    assert.equal(state(env).active, '1.0.0');
    assert.equal(state(env).pending, null);
    assert.equal(state(env).heldBack, '1.0.1');
    assert.ok(!fs.existsSync(path.join(env.HOWLNESS_HOME, 'app', '1.0.1')));

    const checks = appLog(env).filter((line) => line.startsWith('check-boot 1.0.1')).length;
    const second = await launcher(env, 'update', '--force');
    assert.match(second.text, /held back/);
    assert.equal(appLog(env).filter((line) => line.startsWith('check-boot 1.0.1')).length, checks);

    await publish('1.0.2');
    const third = await launcher(env, 'update', '--force');
    assert.match(third.text, /1\.0\.2 is downloaded/);
  });

  it('does not activate a payload that needs a newer launcher', async () => {
    const env = testEnv(registry.url);
    await launcher(env);
    await publish('1.0.1', { minLauncher: '9.0.0' });
    const { code, text } = await launcher(env, 'update', '--force');
    assert.equal(code, 1);
    assert.match(text, /npx howlness@latest/);
    assert.equal(state(env).pending, null);
    assert.equal(state(env).launcherOutdated, '1.0.1');
  });
});

describe('Copilot-only edition', () => {
  const publishCopilot = (version, options) => registry.publish('howlness-app-copilot', version, payloadFiles(version, { edition: 'copilot', ...options }));

  it('--copilot-only installs the package without PI and remembers the choice', async () => {
    const env = testEnv(registry.url);
    const { code } = await launcher(env, '--copilot-only');
    assert.equal(code, 0);
    assert.equal(state(env).edition, 'copilot');
    assert.equal(state(env).active, '1.0.0');
    assert.ok(fs.existsSync(path.join(env.HOWLNESS_HOME, 'app', '1.0.0', 'node_modules', 'howlness-app-copilot')));
    assert.ok(!fs.existsSync(path.join(env.HOWLNESS_HOME, 'app', '1.0.0', 'node_modules', 'howlness-app')));
    assert.equal(appLog(env).at(-1), 'start 1.0.0 copilot launcher=yes');
    // Later starts and the shortcut pass no flag: the edition sticks.
    await launcher(env);
    assert.equal(state(env).edition, 'copilot');
    assert.equal(appLog(env).at(-1), 'start 1.0.0 copilot launcher=yes');
  });

  it('updates follow the edition: a new full version is ignored, a new Copilot-only one is taken', async () => {
    const env = testEnv(registry.url);
    await launcher(env, '--copilot-only');
    await publish('1.0.1');
    assert.match((await launcher(env, 'update', '--force')).text, /newest version/);
    await publishCopilot('1.0.1');
    const { text } = await launcher(env, 'update', '--force');
    assert.match(text, /1\.0\.1 is downloaded/);
    assert.equal(state(env).pending, '1.0.1');
  });

  it('--full switches back: the other package is installed and the Copilot-only one removed', async () => {
    const env = testEnv(registry.url);
    await launcher(env, '--copilot-only');
    const { code, text } = await launcher(env, '--full');
    assert.equal(code, 0);
    assert.match(text, /Switching to the full edition/);
    assert.equal(state(env).edition, 'full');
    assert.ok(fs.existsSync(path.join(env.HOWLNESS_HOME, 'app', '1.0.0', 'node_modules', 'howlness-app')));
    assert.ok(!fs.existsSync(path.join(env.HOWLNESS_HOME, 'app', '1.0.0', 'node_modules', 'howlness-app-copilot')));
    assert.equal(appLog(env).at(-1), 'start 1.0.0 launcher=yes');
  });

  it('refuses both flags at once', async () => {
    const env = testEnv(registry.url);
    assert.equal((await launcher(env, '--copilot-only', '--full')).code, 2);
    assert.ok(!fs.existsSync(path.join(env.HOWLNESS_HOME, 'state.json')));
  });
});

describe('rollback', () => {
  it('goes back to the previous version after two failed starts and holds the bad one back', async () => {
    const env = testEnv(registry.url);
    await launcher(env);
    await publish('1.0.1', { start: 'crash' });
    await launcher(env, 'update', '--force');
    const { code, text } = await launcher(env);
    assert.equal(code, 0);
    assert.match(text, /1\.0\.1 would not start, so 1\.0\.0 is running instead/);
    assert.equal(state(env).active, '1.0.0');
    assert.equal(state(env).heldBack, '1.0.1');
    assert.deepEqual(appLog(env).filter((line) => line.startsWith('start')), ['start 1.0.0 launcher=yes', 'start 1.0.1 launcher=yes', 'start 1.0.1 launcher=yes', 'start 1.0.0 launcher=yes']);

    const again = await launcher(env, 'update', '--force');
    assert.match(again.text, /held back/);
  });

  it('goes back by hand with `rollback`, and says so when there is nothing to go back to', async () => {
    const env = testEnv(registry.url);
    await launcher(env);
    assert.equal((await launcher(env, 'rollback')).code, 1);
    await publish('1.0.1');
    await launcher(env, 'update', '--force');
    await launcher(env);
    const { text } = await launcher(env, 'rollback');
    assert.match(text, /Now on 1\.0\.0/);
    assert.equal(state(env).active, '1.0.0');
    assert.equal(state(env).heldBack, '1.0.1');
  });
});

describe('uninstall', () => {
  it('removes the install and the shortcut but keeps the sessions, unless purged', async () => {
    const env = testEnv(registry.url);
    await launcher(env);
    fs.mkdirSync(env.HOWLNESS_USER_DATA, { recursive: true });
    fs.writeFileSync(path.join(env.HOWLNESS_USER_DATA, 'session.json'), '{}');
    await launcher(env, 'uninstall');
    assert.ok(!fs.existsSync(env.HOWLNESS_HOME));
    assert.ok(!fs.existsSync(shortcutPath(env)));
    assert.ok(fs.existsSync(path.join(env.HOWLNESS_USER_DATA, 'session.json')));

    await launcher(env, 'uninstall', '--purge');
    assert.ok(!fs.existsSync(env.HOWLNESS_USER_DATA));
  });
});

describe('start-menu shortcut', { skip: process.platform !== 'win32' }, () => {
  // The shell itself is the judge: read the file back through the COM object Explorer uses.
  it('points at a window-less node and the launcher copy', async () => {
    const env = testEnv(registry.url);
    await launcher(env);
    const file = path.join(env.HOWLNESS_START_MENU, 'howlness.lnk');
    const script = '$s = (New-Object -ComObject WScript.Shell).CreateShortcut($env:LNK_FILE); ConvertTo-Json @{ t = $s.TargetPath; a = $s.Arguments; w = $s.WorkingDirectory; s = $s.WindowStyle } -Compress';
    const read = JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', env: { ...process.env, LNK_FILE: file } }));
    // The shell hands paths back in their long form while a temp folder can be an 8.3 short one
    // (CI's is C:\Users\RUNNER~1\...), so compare the files the paths name, not their spelling.
    const real = (p) => fs.realpathSync.native(p).toLowerCase();
    // The window-less copy of node: no console opens when the shortcut is used.
    assert.equal(real(read.t), real(path.join(env.HOWLNESS_HOME, 'bin', 'howlnessw.exe')));
    assert.match(read.a, /^".*"$/);
    assert.equal(real(read.a.slice(1, -1)), real(path.join(env.HOWLNESS_HOME, 'launcher', 'bin', 'howlness.mjs')));
    assert.equal(real(read.w), real(env.HOWLNESS_HOME));
    assert.equal(read.s, 7);
  });
});

describe('app entry off Windows', () => {
  it('is named and placed per platform', () => {
    const env = { HOME: '/home/u' };
    assert.equal(shortcutName('win32'), 'howlness.lnk');
    assert.equal(shortcutName('darwin'), 'howlness.app');
    assert.equal(shortcutName('linux'), 'howlness.desktop');
    assert.equal(appEntryDir({ ...env, XDG_DATA_HOME: '/xdg' }, 'linux'), path.join('/xdg', 'applications'));
    assert.ok(appEntryDir(env, 'darwin').endsWith(path.join('', 'Applications')));
    assert.equal(appEntryDir({ HOWLNESS_START_MENU: '/menu' }, 'darwin'), path.resolve('/menu'));
  });

  it('quotes paths for sh and for a desktop entry', () => {
    assert.equal(shQuote("/Users/a b/it's"), `'/Users/a b/it'\\''s'`);
    assert.equal(execQuote('/home/a b/$x"`\\'), '"/home/a b/\\$x\\"\\`\\\\"');
  });

  it('runs the launcher with the recorded node, on the login shell\'s PATH', () => {
    const script = macLauncherScript('/opt/node/bin/node', '/Users/a/Library/Application Support/howlness/launcher/bin/howlness.mjs');
    assert.match(script, /^#!\/bin\/sh\n/);
    assert.match(script, /"\$SHELL" -lc 'printf %s "\$PATH"'/);
    assert.ok(script.includes(`exec '/opt/node/bin/node' '/Users/a/Library/Application Support/howlness/launcher/bin/howlness.mjs' "$@"`));
    const plist = macInfoPlist('0.3.0');
    assert.match(plist, /<key>CFBundleExecutable<\/key>\n  <string>howlness<\/string>/);
    assert.match(plist, /<key>LSUIElement<\/key>\n  <true\/>/);
    const entry = desktopEntry('/usr/bin/node', '/home/a/.local/share/howlness/launcher/bin/howlness.mjs', '/i.png');
    assert.match(entry, /^\[Desktop Entry\]\n/);
    assert.match(entry, /\nExec="\/usr\/bin\/node" "\/home\/a\/\.local\/share\/howlness\/launcher\/bin\/howlness\.mjs"\n/);
    assert.match(entry, /\nIcon=\/i\.png\n/);
  });

  it('wraps the 512 px PNG in an icns the bundle names', () => {
    const png = Buffer.alloc(40);
    png.write('\x89PNG', 0, 'latin1');
    png.writeUInt32BE(512, 16);
    png.writeUInt32BE(512, 20);
    const icns = pngToIcns(png);
    assert.equal(icns.toString('latin1', 0, 4), 'icns');
    assert.equal(icns.readUInt32BE(4), icns.length);
    assert.equal(icns.toString('latin1', 8, 12), 'ic09');
    assert.equal(icns.readUInt32BE(12), 8 + png.length);
    assert.ok(icns.subarray(16).equals(png));
    assert.throws(() => pngToIcns(Buffer.from('not a png at all, really not')), /not a PNG/);
    assert.match(macInfoPlist('0.3.0', { icon: true }), /<key>CFBundleIconFile<\/key>\n  <string>howlness<\/string>/);
    assert.doesNotMatch(macInfoPlist('0.3.0'), /CFBundleIconFile/);
  });

  it('is written on first run and points at the launcher copy', { skip: process.platform === 'win32' }, async () => {
    const env = testEnv(registry.url);
    await launcher(env);
    const file = shortcutPath(env);
    const launcherBin = path.join(env.HOWLNESS_HOME, 'launcher', 'bin', 'howlness.mjs');
    if (process.platform === 'darwin') {
      const exe = path.join(file, 'Contents', 'MacOS', 'howlness');
      assert.ok(fs.statSync(exe).mode & 0o111, 'the bundle executable is not executable');
      assert.ok(fs.readFileSync(exe, 'utf8').includes(shQuote(launcherBin)));
      assert.ok(fs.existsSync(path.join(file, 'Contents', 'Info.plist')));
    } else {
      assert.ok(fs.readFileSync(file, 'utf8').includes(execQuote(launcherBin)));
    }
  });
});

describe('restart to apply an update', () => {
  it('start --after=<pid> waits for that process to exit before it starts the new version', async () => {
    const env = testEnv(registry.url);
    await launcher(env);
    await publish('1.0.1');
    await launcher(env, 'update', '--force');
    const running = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 1500)'], { stdio: 'ignore' });
    const exited = new Promise((resolve) => running.on('exit', () => resolve(Date.now())));
    const { code } = await launcher(env, 'start', `--after=${running.pid}`);
    const startedAt = Date.now();
    assert.equal(code, 0);
    assert.ok(startedAt >= (await exited) - 50, 'the launcher started before the old app had exited');
    assert.equal(appLog(env).at(-1), 'start 1.0.1 launcher=yes');
  });
});

describe('window-less node', () => {
  it('flips the PE subsystem from console to windowed and touches nothing else', () => {
    const pe = Buffer.alloc(512);
    pe.writeUInt32LE(0x80, 0x3c);
    pe.write('PE\0\0', 0x80, 'latin1');
    pe.writeUInt16LE(3, 0x80 + 24 + 68);
    const out = asWindowedExe(pe);
    assert.equal(out.readUInt16LE(0x80 + 24 + 68), 2);
    assert.equal(pe.readUInt16LE(0x80 + 24 + 68), 3, 'the input is not modified');
    out.writeUInt16LE(3, 0x80 + 24 + 68);
    assert.deepEqual(out, pe);
  });

  it('refuses a file that is not a Windows executable', () => {
    assert.throws(() => asWindowedExe(Buffer.from('#!/usr/bin/env node\n'.repeat(10))), /not a Windows executable/);
  });
});
