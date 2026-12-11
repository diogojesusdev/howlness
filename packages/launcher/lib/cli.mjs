import { createContext } from './context.mjs';
import { rmDir } from './install.mjs';
import { removeShortcut } from './shortcut.mjs';
import { readState } from './state.mjs';
import { rollback, selfInstall, start, waitForExit } from './start.mjs';
import { update } from './update.mjs';
import { userDataDir } from './paths.mjs';

const HELP = `howlness: installs, starts and updates the howlness desktop app

  howlness              install if needed, then start (the default)
  howlness update       check for a newer version now and download it (--force ignores the 6 h rate limit)
  howlness rollback     go back to the previous version
  howlness status       what is installed, and why an update was refused
  howlness uninstall    remove the app, the shortcut and the launcher (your sessions stay; --purge removes them too)
`;

const MESSAGES = {
  pending: (r) => `Version ${r.version} is downloaded and starts the next time you open howlness.`,
  current: () => 'You are on the newest version.',
  skipped: () => 'Checked a moment ago; use --force to check again.',
  offline: () => 'Could not reach the npm registry; staying on the installed version.',
  'held-back': (r) => `Version ${r.version} failed before and is held back until a newer one is published.`,
  'needs-launcher': (r) => r.error,
  failed: (r) => `Could not install ${r.version}: ${r.error}`,
};

/** Runs one command; returns the process exit code. Everything it prints goes through `print`. */
export async function main(argv, { env = process.env, print = (line) => console.log(line) } = {}) {
  const [first, ...rest] = argv;
  const command = !first || first.startsWith('-') ? 'start' : first;
  const flags = new Set(first?.startsWith('-') ? argv : rest);
  if (flags.has('--help') || flags.has('-h') || command === 'help') {
    print(HELP);
    return 0;
  }
  const background = flags.has('--background');
  const ctx = createContext({ env, interactive: !background, echo: !background, out: (line) => print(line) });

  try {
    switch (command) {
      case 'start': {
        const after = Number(argv.find((arg) => arg.startsWith('--after='))?.slice('--after='.length));
        if (Number.isInteger(after) && after > 0) await waitForExit(after);
        const result = await start(ctx);
        if (result.rolledBack) print(`howlness ${result.failed} would not start, so ${result.started} is running instead.`);
        return 0;
      }
      case 'update': {
        selfInstall(ctx);
        const result = await update(ctx, { force: flags.has('--force') });
        if (!background) print(MESSAGES[result.status](result));
        return result.status === 'failed' || result.status === 'needs-launcher' ? 1 : 0;
      }
      case 'rollback': {
        print(`Now on ${rollback(ctx)}. It starts the next time you open howlness.`);
        return 0;
      }
      case 'status': {
        const state = readState(ctx.layout.state);
        print(JSON.stringify({ home: ctx.layout.home, launcher: ctx.launcherVersion, ...state }, null, 2));
        return 0;
      }
      case 'uninstall': {
        const shortcut = removeShortcut(ctx);
        rmDir(ctx.layout.home);
        if (flags.has('--purge')) rmDir(userDataDir(env));
        print(`Removed ${ctx.layout.home}${shortcut ? ` and ${shortcut}` : ''}.${flags.has('--purge') ? '' : ` Your sessions are kept in ${userDataDir(env)}.`}`);
        return 0;
      }
      default:
        print(`Unknown command: ${command}\n\n${HELP}`);
        return 2;
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    ctx.log.error(message);
    if (!background) print(`\nhowlness: ${message}`);
    return 1;
  }
}
