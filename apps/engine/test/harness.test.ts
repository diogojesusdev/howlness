import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EngineEvent, HarnessCheck, HarnessPendingSession } from '@howlness/protocol';
import { SettingsStore } from '../src/config.js';
import {
  HarnessHost,
  buildShellProbe,
  detectSourceRoot,
  diffHarnessTree,
  looksLikeCheckout,
  planApply,
  relaunchCommand,
  scanHarnessTree,
  withShellBaseline,
} from '../src/harness.js';
import { ScopeStore } from '../src/scopes.js';
import { EventHub } from '../src/ws.js';
import { repoRoot, tempDir } from './helpers/tmp.js';

const CHECK: HarnessCheck = { ok: true, at: new Date().toISOString(), durationMs: 12, output: '' };
const FAILED: HarnessCheck = { ok: false, at: new Date().toISOString(), durationMs: 12, output: 'SyntaxError: bad token' };

/** A directory shaped like the checkout, so detection and scanning have something real to look at. */
function makeCheckout(dir: string): string {
  const files: Record<string, string> = {
    'package.json': JSON.stringify({ name: 'howlness', workspaces: ['apps/*', 'packages/*'] }),
    'apps/engine/src/main.ts': 'export const ready = true;\n',
    'apps/engine/package.json': JSON.stringify({ name: '@howlness/engine' }),
    'packages/protocol/src/index.ts': 'export type Wire = string;\n',
    'apps/desktop/src/App.svelte': '<div>harness</div>\n',
    'apps/desktop/electron/main.ts': 'export const shell = 1;\n',
  };
  for (const [file, content] of Object.entries(files)) {
    const full = path.join(dir, file);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }
  return dir;
}

function touch(dir: string, file: string, content: string): void {
  const full = path.join(dir, file);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
}

const pending = (id: string, title: string, state: HarnessPendingSession['state'] = 'running'): HarnessPendingSession => ({ id, title, state });

describe('finding the source checkout', () => {
  it('walks up from the running module to the repository', () => {
    const root = makeCheckout(tempDir('harness-root-'));
    const nested = path.join(root, 'apps', 'engine', 'src');
    expect(looksLikeCheckout(root)).toBe(true);
    expect(detectSourceRoot(nested)).toBe(root);
  });

  it('recognises a packaged bundle as not a checkout', () => {
    const dir = tempDir('harness-pkg-');
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'howlness-engine-bundle' }));
    expect(looksLikeCheckout(dir)).toBe(false);
  });

  it('honours an explicit source root, and ignores one that is not a checkout', () => {
    const root = makeCheckout(tempDir('harness-override-'));
    const previous = process.env.HOWLNESS_SOURCE_ROOT;
    try {
      process.env.HOWLNESS_SOURCE_ROOT = root;
      expect(detectSourceRoot(path.join(repoRoot, 'apps', 'engine', 'src'))).toBe(root);
      process.env.HOWLNESS_SOURCE_ROOT = path.join(root, 'nope');
      expect(detectSourceRoot(path.join(root, 'apps', 'engine', 'src'))).toBe(root);
    } finally {
      if (previous === undefined) delete process.env.HOWLNESS_SOURCE_ROOT;
      else process.env.HOWLNESS_SOURCE_ROOT = previous;
    }
  });

  it('rebuilds the exact command this engine was started with', () => {
    const command = relaunchCommand('C:\\node\\node.exe', ['--import', 'tsx-loader.mjs'], ['C:\\node\\node.exe', 'C:\\app\\main.ts', '--flag']);
    expect(command).toEqual(['C:\\node\\node.exe', '--import', 'tsx-loader.mjs', 'C:\\app\\main.ts', '--flag']);
  });
});

describe('what differs from the running code', () => {
  it('classifies changed files by area', () => {
    const root = makeCheckout(tempDir('harness-diff-'));
    const before = scanHarnessTree(root);
    touch(root, 'apps/engine/src/main.ts', 'export const ready = false;\n');
    touch(root, 'apps/desktop/src/App.svelte', '<div>changed</div>\n');
    touch(root, 'apps/desktop/electron/main.ts', 'export const shell = 2;\n');
    touch(root, 'apps/engine/src/extra.ts', 'export const extra = 1;\n');
    const changed = diffHarnessTree(before, scanHarnessTree(root));
    expect(changed).toEqual(expect.arrayContaining([
      { path: 'apps/engine/src/main.ts', area: 'engine' },
      { path: 'apps/engine/src/extra.ts', area: 'engine' },
      { path: 'apps/desktop/src/App.svelte', area: 'ui' },
      { path: 'apps/desktop/electron/main.ts', area: 'shell' },
    ]));
  });

  it('ignores files that did not change', () => {
    const root = makeCheckout(tempDir('harness-same-'));
    expect(diffHarnessTree(scanHarnessTree(root), scanHarnessTree(root))).toEqual([]);
  });
});

describe('who a restart would interrupt', () => {
  it('lets the asking session through in turn mode', () => {
    const plan = planApply({ pending: [pending('s1', 'Fix the rail')], when: 'turn', by: 's1' });
    expect(plan.allowed).toBe(true);
  });

  it('refuses while another session is working, and says which', () => {
    const plan = planApply({ pending: [pending('s1', 'Fix the rail'), pending('s2', 'Review', 'needs')], when: 'turn', by: 's1' });
    expect(plan.allowed).toBe(false);
    expect(plan.pending.map((session) => session.id)).toEqual(['s2']);
    expect(plan.reason).toContain('"Review"');
  });

  it('allows a forced restart', () => {
    expect(planApply({ pending: [pending('s2', 'Review')], force: true }).allowed).toBe(true);
  });

  it('does not filter the asking session for an immediate restart', () => {
    const plan = planApply({ pending: [pending('s1', 'Fix the rail')], when: 'now', by: 's1' });
    expect(plan.allowed).toBe(false);
  });
});

describe('the harness host', () => {
  let dataDir: string;
  let previousDataDir: string | undefined;
  let root: string;
  let settings: SettingsStore;
  let scopes: ScopeStore;
  let pendingNow: HarnessPendingSession[];

  beforeEach(() => {
    dataDir = tempDir('harness-host-');
    previousDataDir = process.env.HOWLNESS_DATA_DIR;
    process.env.HOWLNESS_DATA_DIR = dataDir;
    root = makeCheckout(tempDir('harness-src-'));
    settings = new SettingsStore();
    scopes = new ScopeStore();
    pendingNow = [];
  });

  afterEach(() => {
    if (previousDataDir === undefined) delete process.env.HOWLNESS_DATA_DIR;
    else process.env.HOWLNESS_DATA_DIR = previousDataDir;
    vi.useRealTimers();
  });

  const host = (hooks: { probe?: () => Promise<HarnessCheck>; restart?: (by: string) => void } = {}, autoDelayMs = 0) => new HarnessHost({
    scopes,
    settings,
    hub: new EventHub(),
    pendingSessions: () => pendingNow,
    root,
    autoDelayMs,
    testHooks: hooks,
  });

  it('registers the source as a pinned, non-removable scope', () => {
    const harness = host();
    const self = harness.scope;
    expect(self).not.toBeNull();
    expect(self!.self).toBe(true);
    expect(self!.path).toBe(root);
    expect(scopes.list()[0]!.id).toBe(self!.id);
    expect(() => scopes.remove(self!.id)).toThrow(/always listed/i);
    expect(() => scopes.rename(self!.id, 'something else')).toThrow(/keeps its name/i);
    // A second boot with the same source does not duplicate the row.
    expect(new HarnessHost({ scopes, settings, hub: new EventHub(), pendingSessions: () => [], root }).scope!.id).toBe(self!.id);
    expect(scopes.list().filter((scope) => scope.self)).toHaveLength(1);
  });

  it('moves the harness mark when the source checkout changes', () => {
    const harness = host();
    const first = harness.scope!.id;
    const other = makeCheckout(tempDir('harness-other-'));
    const moved = new HarnessHost({ scopes, settings, hub: new EventHub(), pendingSessions: () => [], root: other });
    expect(moved.scope!.path).toBe(other);
    expect(scopes.list().filter((scope) => scope.self).map((scope) => scope.id)).toEqual([moved.scope!.id]);
    expect(scopes.list()[0]!.id).toBe(moved.scope!.id);
    // The old checkout stays as a normal folder the user can rename or remove.
    expect(scopes.list().find((scope) => scope.id === first)!.self).toBe(false);
  });

  it('reports engine changes as a restart and UI changes as hot reload', async () => {
    const harness = host();
    expect((await harness.status()).requiresRestart).toBe(false);
    touch(root, 'apps/desktop/src/App.svelte', '<div>hot</div>\n');
    const uiOnly = await harness.status();
    expect(uiOnly.uiChanged).toBe(true);
    expect(uiOnly.requiresRestart).toBe(false);
    touch(root, 'apps/engine/src/main.ts', 'export const hot = 1;\n');
    const withEngine = await harness.status();
    expect(withEngine.requiresRestart).toBe(true);
    expect(withEngine.changed.map((file) => file.path)).toContain('apps/engine/src/main.ts');
    // Each status() fingerprints the checkout; on a loaded machine that can take
    // well over the 10s default, which says nothing about the code being wrong.
  }, 30_000);

  it('tells the agent which sessions a restart would interrupt', async () => {
    const harness = host();
    touch(root, 'apps/engine/src/main.ts', 'export const hot = 1;\n');
    pendingNow = [pending('s1', 'Fix the rail')];
    const digest = await harness.describe();
    expect(digest).toContain('"Fix the rail"');
    expect(digest).toContain('apps/engine/src/main.ts');
  });

  it('refuses to apply when nothing changed', async () => {
    const restart = vi.fn();
    await expect(host({ probe: async () => CHECK, restart }).apply({ when: 'now' })).rejects.toThrow(/Nothing to apply/);
    expect(restart).not.toHaveBeenCalled();
  });

  it('does not touch the harness when the new code cannot start', async () => {
    const restart = vi.fn();
    const harness = host({ probe: async () => FAILED, restart });
    touch(root, 'apps/engine/src/main.ts', 'export const broken = ;\n');
    await expect(harness.apply({ when: 'now' })).rejects.toThrow(/did not start/);
    expect(restart).not.toHaveBeenCalled();
  });

  it('refuses an immediate restart while another session works', async () => {
    const restart = vi.fn();
    const harness = host({ probe: async () => CHECK, restart });
    touch(root, 'apps/engine/src/main.ts', 'export const hot = 1;\n');
    pendingNow = [pending('s2', 'Review the diff', 'needs')];
    await expect(harness.apply({ when: 'now' })).rejects.toThrow(/Review the diff/);
    expect(restart).not.toHaveBeenCalled();
  });

  it('restarts when the user confirms despite the warning', async () => {
    const restart = vi.fn();
    const harness = host({ probe: async () => CHECK, restart });
    touch(root, 'apps/engine/src/main.ts', 'export const hot = 1;\n');
    pendingNow = [pending('s2', 'Review the diff')];
    const result = await harness.apply({ when: 'now', force: true });
    expect(result.ok).toBe(true);
    expect(restart).toHaveBeenCalledWith('ui');
  });

  it('waits for the asking session to finish its turn before restarting', async () => {
    const restart = vi.fn();
    const harness = host({ probe: async () => CHECK, restart });
    touch(root, 'apps/engine/src/main.ts', 'export const hot = 1;\n');
    pendingNow = [pending('s1', 'Change the engine')];
    const result = await harness.apply({ when: 'turn', by: 's1' });
    expect(result.status.scheduledAt).toBeTruthy();
    expect(restart).not.toHaveBeenCalled();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(restart).not.toHaveBeenCalled();
    // The turn ends: the session is idle, so the queued restart goes ahead.
    pendingNow = [];
    harness.onSessionSettled('s1');
    await vi.waitFor(() => expect(restart).toHaveBeenCalledWith('s1'), { timeout: 2_000 });
  });

  it('waits for other sessions when a queued restart cannot go yet', async () => {
    const restart = vi.fn();
    const harness = host({ probe: async () => CHECK, restart });
    touch(root, 'apps/engine/src/main.ts', 'export const hot = 1;\n');
    pendingNow = [pending('s2', 'Still working')];
    await harness.apply({ when: 'turn', by: 's1', force: true });
    harness.onSessionSettled('s1');
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(restart).not.toHaveBeenCalled();
    pendingNow = [];
    harness.poll();
    await vi.waitFor(() => expect(restart).toHaveBeenCalledWith('s1'), { timeout: 2_000 });
  });

  it('restarts on its own only when auto-apply is on and nothing is running', async () => {
    const restart = vi.fn();
    const harness = host({ probe: async () => CHECK, restart });
    touch(root, 'apps/engine/src/main.ts', 'export const hot = 1;\n');

    harness.poll();
    harness.poll();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(restart).not.toHaveBeenCalled();
    expect(harness.snapshot().autoApply).toBe(false);

    harness.setAuto(true);
    harness.poll();
    harness.poll();
    await vi.waitFor(() => expect(restart).toHaveBeenCalledWith('auto'), { timeout: 2_000 });
  });

  it('skips the automatic restart when the new code does not start', async () => {
    const restart = vi.fn();
    const harness = host({ probe: async () => FAILED, restart });
    touch(root, 'apps/engine/src/main.ts', 'export const broken = ;\n');
    harness.setAuto(true);
    harness.poll();
    harness.poll();
    await vi.waitFor(() => expect(harness.snapshot().check).toBeTruthy(), { timeout: 2_000 });
    expect(harness.snapshot().check?.ok).toBe(false);
    expect(restart).not.toHaveBeenCalled();
  });

  it('keeps auto-restart paused after a snooze', async () => {
    const restart = vi.fn();
    const harness = host({ probe: async () => CHECK, restart });
    touch(root, 'apps/engine/src/main.ts', 'export const hot = 1;\n');
    harness.setAuto(true);
    harness.snooze();
    harness.poll();
    harness.poll();
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(restart).not.toHaveBeenCalled();
    expect(harness.snapshot().snoozedUntil).toBeTruthy();
  });
});

describe('the desktop shell is judged against when the shell started', () => {
  const longAgo = (dir: string, file: string) => {
    const old = new Date(Date.now() - 120_000);
    fs.utimesSync(path.join(dir, file), old, old);
  };

  it('ignores shell files when there is no shell (a browser dev run)', () => {
    const root = makeCheckout(tempDir('harness-noshell-'));
    const before = scanHarnessTree(root);
    touch(root, 'apps/desktop/electron/main.ts', 'export const shell = 2;\n');
    const current = scanHarnessTree(root);
    expect(withShellBaseline(diffHarnessTree(before, current), current, null, false)).toEqual([]);
  });

  it('keeps the engine-boot comparison for a shell that did not say when it started', () => {
    const root = makeCheckout(tempDir('harness-noclock-'));
    const before = scanHarnessTree(root);
    touch(root, 'apps/desktop/electron/main.ts', 'export const shell = 2;\n');
    const current = scanHarnessTree(root);
    expect(withShellBaseline(diffHarnessTree(before, current), current, null, true)).toEqual([
      { path: 'apps/desktop/electron/main.ts', area: 'shell' },
    ]);
  });

  it('marks only files written after the shell started, whatever the engine booted with', () => {
    const root = makeCheckout(tempDir('harness-clock-'));
    longAgo(root, 'apps/desktop/electron/main.ts');
    const startedAt = Date.now() - 30_000;
    // The engine restarted after the edit, so its own snapshot already contains it: no diff.
    const engineSnapshot = scanHarnessTree(root);
    touch(root, 'apps/desktop/electron/main.ts', 'export const shell = 2;\n');
    const afterEdit = scanHarnessTree(root);
    const rebooted = scanHarnessTree(root);
    expect(diffHarnessTree(rebooted, afterEdit)).toEqual([]);
    expect(withShellBaseline(diffHarnessTree(rebooted, afterEdit), afterEdit, startedAt, true)).toEqual([
      { path: 'apps/desktop/electron/main.ts', area: 'shell' },
    ]);
    // Untouched since the shell started: clean.
    expect(withShellBaseline([], engineSnapshot, startedAt, true)).toEqual([]);
  });

  describe('through the host', () => {
    let root: string;
    let previousDataDir: string | undefined;
    let hub: EventHub;
    let events: EngineEvent[];

    beforeEach(() => {
      previousDataDir = process.env.HOWLNESS_DATA_DIR;
      process.env.HOWLNESS_DATA_DIR = tempDir('harness-shell-data-');
      root = makeCheckout(tempDir('harness-shell-src-'));
      longAgo(root, 'apps/desktop/electron/main.ts');
      hub = new EventHub();
      events = [];
      hub.subscribe((event) => events.push(event));
    });

    afterEach(() => {
      if (previousDataDir === undefined) delete process.env.HOWLNESS_DATA_DIR;
      else process.env.HOWLNESS_DATA_DIR = previousDataDir;
    });

    const host = (extra: { supervised?: boolean; shellStartedAt?: number | null } = {}) => new HarnessHost({
      scopes: new ScopeStore(),
      settings: new SettingsStore(),
      hub,
      pendingSessions: () => [],
      root,
      autoDelayMs: 0,
      testHooks: { probe: async () => CHECK, restart: () => undefined },
      ...extra,
    });

    it('asks for a relaunch, not an engine restart, when only the shell changed', async () => {
      const harness = host({ supervised: true, shellStartedAt: Date.now() - 30_000 });
      expect((await harness.status()).requiresRelaunch).toBe(false);
      touch(root, 'apps/desktop/electron/tray.ts', 'export const tooltip = "x";\n');
      const status = await harness.status();
      expect(status.requiresRelaunch).toBe(true);
      expect(status.requiresRestart).toBe(false);
      expect(await harness.describe()).toContain('relaunches the app window');

      const result = await harness.apply({ when: 'now' });
      expect(result.ok).toBe(true);
      const restart = events.find((event) => event.type === 'harness.restart');
      expect(restart).toMatchObject({ type: 'harness.restart', relaunch: true });
    });

    it('does not mark a plain engine change as a relaunch', async () => {
      const harness = host({ supervised: true, shellStartedAt: Date.now() - 30_000 });
      touch(root, 'apps/engine/src/main.ts', 'export const hot = 1;\n');
      await harness.apply({ when: 'now' });
      const restart = events.find((event) => event.type === 'harness.restart');
      expect(restart).toBeTruthy();
      expect((restart as { relaunch?: boolean }).relaunch).toBeUndefined();
    });

    it('still reports the shell change after the engine restarted (a second boot)', async () => {
      const startedAt = Date.now() - 30_000;
      touch(root, 'apps/desktop/electron/tray.ts', 'export const tooltip = "x";\n');
      expect((await host({ supervised: true, shellStartedAt: startedAt }).status()).requiresRelaunch).toBe(true);
      // A fresh HarnessHost is what an engine restart creates: its boot snapshot already holds the edit.
      expect((await host({ supervised: true, shellStartedAt: startedAt }).status()).requiresRelaunch).toBe(true);
      // The shell relaunched later than the edit: nothing is pending any more.
      expect((await host({ supervised: true, shellStartedAt: Date.now() + 60_000 }).status()).requiresRelaunch).toBe(false);
    });

    it('has nothing to relaunch without a shell', async () => {
      const harness = host({ supervised: false });
      touch(root, 'apps/desktop/electron/tray.ts', 'export const tooltip = "x";\n');
      expect((await harness.status()).requiresRelaunch).toBe(false);
      await expect(harness.apply({ when: 'now' })).rejects.toThrow(/Nothing to apply/);
    });
  });

  describe('the build check', () => {
    const write = (dir: string, file: string, text: string) => {
      fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
      fs.writeFileSync(path.join(dir, file), text);
    };

    it('accepts a shell that bundles', async () => {
      const root = tempDir('shell-build-ok-');
      write(root, 'apps/desktop/electron/main.ts', "import { app } from 'electron';\nexport const name: string = String(app);\n");
      write(root, 'apps/desktop/electron/preload.ts', "import { contextBridge } from 'electron';\nvoid contextBridge;\n");
      const result = await buildShellProbe(root, path.join(root, 'out'));
      expect(result).toEqual({ ok: true, output: '' });
      expect(fs.existsSync(path.join(root, 'out', 'main.js'))).toBe(true);
    });

    it('refuses a shell that does not build, and says where', async () => {
      const root = tempDir('shell-build-bad-');
      write(root, 'apps/desktop/electron/main.ts', 'export const broken = ;\n');
      write(root, 'apps/desktop/electron/preload.ts', 'export {};\n');
      const result = await buildShellProbe(root, path.join(root, 'out'));
      expect(result.ok).toBe(false);
      expect(result.output).toContain('The desktop shell does not build');
      expect(result.output).toContain('main.ts');
    });
  });
});
