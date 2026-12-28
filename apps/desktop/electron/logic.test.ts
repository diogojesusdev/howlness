import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  APP_CSP,
  APP_USER_MODEL_ID,
  appDetails,
  appUserModelId,
  detectLayout,
  npmRelaunchCommand,
  parseEdition,
  parseLayout,
  originOf,
  atLeast,
  buildLaunch,
  isAppUrl,
  isSafeExternalUrl,
  nextZoomLevel,
  parseNotificationRef,
  parseAttention,
  parseReadyLine,
  parseVersion,
  trayIconSize,
  trayLabel,
  TITLEBAR_BG,
  TITLEBAR_FG,
  TITLEBAR_HEIGHT,
  windowChrome,
  zoomActionForKey,
} from './logic';

describe('versions', () => {
  it('reads node version strings', () => {
    expect(parseVersion('v22.19.0')).toEqual([22, 19, 0]);
    expect(parseVersion('24.11.1\n')).toEqual([24, 11, 1]);
    expect(parseVersion('v22.19')).toEqual([22, 19, 0]);
    expect(parseVersion('not a version')).toBeNull();
  });

  it('compares against the PI requirement', () => {
    const minimum: [number, number, number] = [22, 19, 0];
    expect(atLeast([22, 19, 0], minimum)).toBe(true);
    expect(atLeast([22, 18, 9], minimum)).toBe(false);
    expect(atLeast([24, 0, 0], minimum)).toBe(true);
    expect(atLeast([21, 99, 99], minimum)).toBe(false);
  });
});

describe('the engine READY line', () => {
  it('ignores ordinary output', () => {
    expect(parseReadyLine('listening soon')).toBeNull();
    expect(parseReadyLine('')).toBeNull();
  });

  it('parses the handshake', () => {
    const line = 'HOWLNESS_READY {"port":51234,"token":"abc","dataDir":"C:\\\\d","version":"0.1.0","node":"v24.23.0"}';
    expect(parseReadyLine(line)).toEqual({ port: 51234, token: 'abc', dataDir: 'C:\\d', version: '0.1.0', node: 'v24.23.0' });
  });

  it('refuses a READY line that cannot be used', () => {
    expect(() => parseReadyLine('HOWLNESS_READY {nope')).toThrow(/bad READY line/);
    expect(() => parseReadyLine('HOWLNESS_READY {"dataDir":"x"}')).toThrow(/missing port or token/);
  });
});

describe('the tray', () => {
  it('sizes the tray image for the menu bar off Windows', () => {
    expect(trayIconSize('win32')).toBeNull();
    expect(trayIconSize('darwin')).toBe(18);
    expect(trayIconSize('linux')).toBe(16);
  });

  it('says what waits and what runs', () => {
    expect(trayLabel(0, 0)).toBe('howlness');
    expect(trayLabel(2, 0)).toBe('howlness — 2 waiting');
    expect(trayLabel(0, 3)).toBe('howlness — 3 running');
    expect(trayLabel(1, 4)).toBe('howlness — 1 waiting, 4 running');
    expect(trayLabel(1, 0, 3)).toBe('howlness — 1 waiting, 3 unread');
  });

  it('keeps only three whole counts from the page', () => {
    expect(parseAttention({ running: 1, waiting: 2, unread: 3 })).toEqual({ running: 1, waiting: 2, unread: 3 });
    expect(parseAttention({ running: -4, waiting: 2.9, unread: 99999 })).toEqual({ running: 0, waiting: 2, unread: 9999 });
    expect(parseAttention({ running: 1, waiting: 2 })).toBeNull();
    expect(parseAttention({ running: 1, waiting: '2', unread: 3 })).toBeNull();
    expect(parseAttention({ running: Number.NaN, waiting: 0, unread: 0 })).toBeNull();
    expect(parseAttention(null)).toBeNull();
  });
});

describe('the session a notification opens', () => {
  it('keeps the two ids the page sent', () => {
    expect(parseNotificationRef({ scopeId: 'f-1', sessionId: 's-1' })).toEqual({ scopeId: 'f-1', sessionId: 's-1' });
  });

  it('drops anything that is not two non-empty ids', () => {
    expect(parseNotificationRef(null)).toBeNull();
    expect(parseNotificationRef(undefined)).toBeNull();
    expect(parseNotificationRef('s-1')).toBeNull();
    expect(parseNotificationRef({})).toBeNull();
    expect(parseNotificationRef({ scopeId: 'f-1' })).toBeNull();
    expect(parseNotificationRef({ sessionId: 's-1' })).toBeNull();
    expect(parseNotificationRef({ scopeId: '', sessionId: 's-1' })).toBeNull();
    expect(parseNotificationRef({ scopeId: 'f-1', sessionId: '   ' })).toBeNull();
    expect(parseNotificationRef({ scopeId: 7, sessionId: 's-1' })).toBeNull();
  });

  it('ignores ids that arrive with padding', () => {
    expect(parseNotificationRef({ scopeId: ' f-1 ', sessionId: ' s-1 ' })).toEqual({ scopeId: 'f-1', sessionId: 's-1' });
  });
});

describe('what may leave the window', () => {
  it('opens only web and mail links externally', () => {
    expect(isSafeExternalUrl('https://example.com/a?b=1')).toBe(true);
    expect(isSafeExternalUrl('http://localhost:3000')).toBe(true);
    expect(isSafeExternalUrl('mailto:someone@example.com')).toBe(true);
    expect(isSafeExternalUrl('file:///C:/Windows/System32/calc.exe')).toBe(false);
    expect(isSafeExternalUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeExternalUrl('ms-msdt:/id')).toBe(false);
    expect(isSafeExternalUrl('not a url')).toBe(false);
  });

  it('keeps navigation on the app origin', () => {
    const origins = ['app://howlness'];
    expect(isAppUrl('app://howlness/index.html', origins)).toBe(true);
    expect(isAppUrl('app://howlness', origins)).toBe(true);
    expect(isAppUrl('app://evil/index.html', origins)).toBe(false);
    expect(isAppUrl('https://howlness.example.com', origins)).toBe(false);
    expect(isAppUrl('', origins)).toBe(false);
    expect(isAppUrl('http://localhost:1420/', ['http://localhost:1420'])).toBe(true);
    expect(isAppUrl('http://localhost:1421/', ['http://localhost:1420'])).toBe(false);
    expect(isAppUrl('data:text/html,hi', origins)).toBe(false);
  });

  it('carries the page policy', () => {
    expect(APP_CSP).toContain("default-src 'self'");
    expect(APP_CSP).toContain('connect-src');
    expect(APP_CSP).toContain('ws://127.0.0.1:*');
    expect(APP_CSP).not.toContain('unsafe-eval');
    expect(APP_CSP).toContain('frame-src http://127.0.0.1:*');
  });
});

describe('origins of custom schemes', () => {
  it('does not depend on URL.origin, which is "null" for app://', () => {
    expect(new URL('app://howlness/x').origin).toBe('null');
    expect(originOf('app://howlness/index.html')).toBe('app://howlness');
    expect(originOf('http://localhost:1420/a?b#c')).toBe('http://localhost:1420');
    expect(originOf('https://example.com:443/')).toBe('https://example.com');
    expect(originOf('about:blank')).toBeNull();
    expect(originOf('nonsense')).toBeNull();
  });
});

describe('zoom', () => {
  const key = (key: string, extra: Partial<{ control: boolean; meta: boolean; alt: boolean }> = {}) =>
    zoomActionForKey({ key, control: true, meta: false, alt: false, ...extra });

  it('maps the zoom hotkeys', () => {
    expect(key('+')).toBe('in');
    expect(key('=')).toBe('in');
    expect(key('-')).toBe('out');
    expect(key('_')).toBe('out');
    expect(key('0')).toBe('reset');
    expect(key('a')).toBeNull();
  });

  it('needs Ctrl (or Cmd) and no Alt', () => {
    expect(key('+', { control: false })).toBeNull();
    expect(key('+', { control: false, meta: true })).toBe('in');
    expect(key('+', { alt: true })).toBeNull();
  });

  it('steps and clamps the level', () => {
    expect(nextZoomLevel(0, 'in')).toBe(0.5);
    expect(nextZoomLevel(0.5, 'out')).toBe(0);
    expect(nextZoomLevel(3, 'reset')).toBe(0);
    expect(nextZoomLevel(5, 'in')).toBe(5);
    expect(nextZoomLevel(-3, 'out')).toBe(-3);
  });
});

describe('how the engine is launched', () => {
  const base = {
    root: path.join('/repo'),
    engineDir: path.join('/app/resources/engine'),
    dataDir: '/data',
    execPath: '/app/howlness.exe',
    env: { PATH: '/bin', ELECTRON_RUN_AS_NODE: 'leaked' } as NodeJS.ProcessEnv,
  };

  it('runs the bundled engine on Electron\'s own Node when packaged', () => {
    const spec = buildLaunch({ ...base, packaged: true, apiKey: null });
    expect(spec.command).toBe('/app/howlness.exe');
    expect(spec.args).toEqual([path.join('/app/resources/engine', 'main.mjs')]);
    expect(spec.cwd).toBe(base.engineDir);
    expect(spec.env.ELECTRON_RUN_AS_NODE).toBe('1');
    expect(spec.env).toMatchObject({ HOWLNESS_PORT: '0', HOWLNESS_DATA_DIR: '/data', HOWLNESS_HOST: '127.0.0.1' });
    expect(spec.env.OPENROUTER_API_KEY).toBeUndefined();
  });

  it('hands the engine the user home (~/.howlness) only when the shell picked one', () => {
    expect(buildLaunch({ ...base, packaged: true, apiKey: null, homeDir: '/home/me/.howlness' }).env.HOWLNESS_HOME).toBe('/home/me/.howlness');
    expect(buildLaunch({ ...base, packaged: true, apiKey: null }).env.HOWLNESS_HOME).toBeUndefined();
  });

  it("passes the shell's environment through, so developer switches still reach the engine", () => {
    const spec = buildLaunch({ ...base, packaged: false, apiKey: null, env: { PATH: '/bin', HOWLNESS_FAKE_MODEL: '1' } });
    expect(spec.env.PATH).toBe('/bin');
    expect(spec.env.HOWLNESS_FAKE_MODEL).toBe('1');
  });

  it('runs the TypeScript sources through tsx in a checkout', () => {
    const spec = buildLaunch({ ...base, packaged: false, apiKey: 'sk-or-v1-abcdef0123456789' });
    expect(spec.command).toBe('/app/howlness.exe');
    expect(spec.args).toEqual([
      path.join('/repo', 'node_modules', 'tsx', 'dist', 'cli.mjs'),
      path.join('/repo', 'apps', 'engine', 'src', 'main.ts'),
    ]);
    expect(spec.cwd).toBe(base.root);
    expect(spec.env.ELECTRON_RUN_AS_NODE).toBe('1');
    expect(spec.env.OPENROUTER_API_KEY).toBe('sk-or-v1-abcdef0123456789');
  });

  it('never hands a stored key from another service over as the OpenRouter key', () => {
    const spec = buildLaunch({ ...base, packaged: true, apiKey: 'ghp_SECRETSECRETSECRET0123456789' });
    expect(spec.env.OPENROUTER_API_KEY).toBeUndefined();
    // Described, not passed on: the engine says in Settings what is wrong and a session refuses before a provider call.
    const described = JSON.parse(spec.env.HOWLNESS_OPENROUTER_KEY_REFUSED ?? '{}') as { foreign?: { what?: string; prefix?: string } };
    expect(described.foreign).toEqual({ what: 'a GitHub token', prefix: 'ghp_' });
    expect(JSON.stringify(spec.env)).not.toContain('SECRET');
  });

  it('describes a stored value that is not a key at all', () => {
    const spec = buildLaunch({ ...base, packaged: true, apiKey: 'not-a-key' });
    expect(spec.env.OPENROUTER_API_KEY).toBeUndefined();
    expect(JSON.parse(spec.env.HOWLNESS_OPENROUTER_KEY_REFUSED ?? '{}').foreign).toBeNull();
  });

  it('hands a stored DeepSeek key over as the DeepSeek key, on its own variable', () => {
    const deepseek = `sk-${'0123456789abcdef'.repeat(2)}`;
    const spec = buildLaunch({ ...base, packaged: true, apiKey: null, deepseekKey: deepseek });
    expect(spec.env.DEEPSEEK_API_KEY).toBe(deepseek);
    expect(spec.env.OPENROUTER_API_KEY).toBeUndefined();
    expect(spec.env.HOWLNESS_DEEPSEEK_KEY_REFUSED).toBeUndefined();
  });

  it('never hands a stored key from another service over as the DeepSeek key', () => {
    const spec = buildLaunch({ ...base, packaged: true, apiKey: null, deepseekKey: 'sk-or-v1-abcdef0123456789' });
    expect(spec.env.DEEPSEEK_API_KEY).toBeUndefined();
    const described = JSON.parse(spec.env.HOWLNESS_DEEPSEEK_KEY_REFUSED ?? '{}') as { foreign?: { what?: string; prefix?: string } };
    expect(described.foreign).toEqual({ what: 'an OpenRouter key', prefix: 'sk-or-' });
  });

  it("starts the dev launcher's engine bundle when there is one", () => {
    const spec = buildLaunch({ ...base, packaged: false, apiKey: null, devEngine: '/repo/.dev-cache/engine.mjs' });
    expect(spec.args).toEqual(['/repo/.dev-cache/engine.mjs']);
    expect(spec.cwd).toBe(base.root);
    expect(spec.env.ELECTRON_RUN_AS_NODE).toBe('1');
  });

  it('ignores the dev engine bundle in an installed build', () => {
    const spec = buildLaunch({ ...base, packaged: true, apiKey: null, devEngine: '/repo/.dev-cache/engine.mjs' });
    expect(spec.args).toEqual([path.join('/app/resources/engine', 'main.mjs')]);
  });

  it('lets a developer pin another Node, which then must not run as Electron', () => {
    const spec = buildLaunch({ ...base, packaged: false, apiKey: null, customNode: '/opt/node22/node' });
    expect(spec.command).toBe('/opt/node22/node');
    expect(spec.env.ELECTRON_RUN_AS_NODE).toBeUndefined();
  });

  it('ignores the pinned Node in an installed build', () => {
    const spec = buildLaunch({ ...base, packaged: true, apiKey: null, customNode: '/opt/node22/node' });
    expect(spec.command).toBe('/app/howlness.exe');
    expect(spec.env.ELECTRON_RUN_AS_NODE).toBe('1');
  });
});

describe('taskbar identity', () => {
  const input = {
    packaged: false,
    execPath: 'C:\\app\\howlness.exe',
    launcherNode: 'C:\\node\\node.exe',
    iconPath: 'C:\\repo\\apps\\desktop\\build\\icon.ico',
    devLauncher: 'C:\\repo\\scripts\\dev-launch.mjs',
    fakeModel: false,
  };

  it('keeps the installed and dev windows in separate taskbar groups', () => {
    expect(appUserModelId(true)).toBe('com.howlness.app');
    expect(appUserModelId(false)).toBe('com.howlness.app.dev');
  });

  it('matches the appId the installer stamps on its shortcuts', () => {
    const yml = fs.readFileSync(new URL('../electron-builder.yml', import.meta.url), 'utf8');
    expect(/^appId:\s*(\S+)/m.exec(yml)?.[1]).toBe(APP_USER_MODEL_ID);
  });

  it('relaunches the installed exe with the howlness icon', () => {
    expect(appDetails({ ...input, packaged: true })).toEqual({
      appId: 'com.howlness.app',
      appIconPath: input.iconPath,
      appIconIndex: 0,
      relaunchCommand: '"C:\\app\\howlness.exe"',
      relaunchDisplayName: 'howlness',
    });
  });

  it('relaunches the dev window through the detached Node launcher, mock flag included', () => {
    expect(appDetails(input).relaunchCommand).toBe(
      '"C:\\node\\node.exe" "C:\\repo\\scripts\\dev-launch.mjs"',
    );
    const mock = appDetails({ ...input, fakeModel: true });
    expect(mock.relaunchCommand?.endsWith(' --fake')).toBe(true);
    expect(mock.relaunchDisplayName).toBe('howlness (dev, mock)');
  });

  it('sets only the icon when there is no dev launcher to relaunch', () => {
    expect(appDetails({ ...input, devLauncher: null })).toEqual({
      appId: 'com.howlness.app.dev',
      appIconPath: input.iconPath,
      appIconIndex: 0,
    });
  });

  it('does not add a dev relaunch command without the Node launcher', () => {
    expect(appDetails({ ...input, launcherNode: null })).toEqual({
      appId: 'com.howlness.app.dev',
      appIconPath: input.iconPath,
      appIconIndex: 0,
    });
  });
});

describe('edition', () => {
  it('reads the Copilot-only edition from the payload, and treats anything else as the full one', () => {
    expect(parseEdition('{"howlness":{"edition":"copilot","electron":"45.7.0"}}')).toBe('copilot');
    expect(parseEdition('{"howlness":{"electron":"45.7.0"}}')).toBeNull();
    expect(parseEdition('{"howlness":{"edition":"full"}}')).toBeNull();
    expect(parseEdition('not json')).toBeNull();
    expect(parseEdition(null)).toBeNull();
  });
});

describe('the window frame', () => {
  const overlay = { color: TITLEBAR_BG, symbolColor: TITLEBAR_FG, height: TITLEBAR_HEIGHT };

  it('hides the title bar and keeps the native caption buttons over it on Windows and Linux', () => {
    expect(windowChrome('win32')).toEqual({ titleBarStyle: 'hidden', titleBarOverlay: overlay });
    expect(windowChrome('linux')).toEqual({ titleBarStyle: 'hidden', titleBarOverlay: overlay });
    expect(TITLEBAR_HEIGHT).toBe(32);
  });

  it('keeps the native traffic lights on macOS and the framed window elsewhere', () => {
    expect(windowChrome('darwin')).toEqual({ titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 12, y: 10 } });
    expect(windowChrome('darwin').titleBarOverlay).toBeUndefined();
    expect(windowChrome('freebsd')).toEqual({});
  });

  it('matches the top bar: the overlay takes the header colours and the bar height', () => {
    const tokens = fs.readFileSync(new URL('../src/lib/theme/tokens.css', import.meta.url), 'utf8');
    const overrides = fs.readFileSync(new URL('../src/lib/theme/overrides.css', import.meta.url), 'utf8');
    expect(tokens).toContain(`--surface-sunken: ${TITLEBAR_BG};`);
    expect(tokens).toContain(`--text: ${TITLEBAR_FG};`);
    expect(tokens).toContain(`--titlebar-h: ${TITLEBAR_HEIGHT}px;`);
    expect(overrides).toContain('var(--titlebar-h)');
  });
});

describe('layout', () => {
  it('is the installer when packaged, whatever sits next to it', () => {
    expect(detectLayout({ packaged: true, hasBundledEngine: true })).toBe('installer');
  });

  it('is npm when not packaged and the engine bundle ships beside the shell', () => {
    expect(detectLayout({ packaged: false, hasBundledEngine: true })).toBe('npm');
  });

  it('is dev in a checkout, which has no engine bundle next to the shell', () => {
    expect(detectLayout({ packaged: false, hasBundledEngine: false })).toBe('dev');
  });

  it('can be forced, and ignores a value it does not know', () => {
    expect(detectLayout({ packaged: true, hasBundledEngine: false, forced: ' NPM ' })).toBe('npm');
    expect(detectLayout({ packaged: false, hasBundledEngine: true, forced: 'dev' })).toBe('dev');
    expect(detectLayout({ packaged: false, hasBundledEngine: true, forced: 'bogus' })).toBe('npm');
    expect(parseLayout('')).toBeNull();
  });

  it('relaunches an npm pin through the launcher, or not at all when it is unknown', () => {
    expect(npmRelaunchCommand('C:\\node\\node.exe', 'C:\\h\\bin.mjs')).toBe('"C:\\node\\node.exe" "C:\\h\\bin.mjs"');
    expect(npmRelaunchCommand(null, 'x')).toBeNull();
    expect(appDetails({ packaged: false, execPath: 'e', launcherNode: null, iconPath: 'i', devLauncher: null, fakeModel: false, npm: true, npmRelaunch: '"n" "l"' }))
      .toEqual({ appId: 'com.howlness.app', appIconPath: 'i', appIconIndex: 0, relaunchCommand: '"n" "l"', relaunchDisplayName: 'howlness' });
    expect(appDetails({ packaged: false, execPath: 'e', launcherNode: null, iconPath: 'i', devLauncher: null, fakeModel: false, npm: true }).relaunchCommand).toBeUndefined();
  });
});
