import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { changeOfPath, findRoot, OpenSpecDetector } from '../../src/features/openspec/detect.js';
import { copyFixture, FIXTURES } from './fixtures.js';

const temps: string[] = [];
const detectors: OpenSpecDetector[] = [];
afterEach(() => {
  for (const detector of detectors.splice(0)) detector.dispose();
  for (const dir of temps.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function until<T>(probe: () => T | null | undefined, timeoutMs = 5000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = probe();
    if (value) return value;
    await sleep(25);
  }
  throw new Error('timed out');
}

describe('findRoot', () => {
  it('detects a store with its id and custom schema', () => {
    const root = path.join(FIXTURES, 'tdd-store');
    expect(findRoot(root)).toEqual({ root: path.resolve(root), storeId: 'fixture-store', schema: 'tdd-workflow' });
  });

  it('detects a plain OpenSpec project that is not a store', () => {
    expect(findRoot(path.join(FIXTURES, 'default-schema'))).toMatchObject({ storeId: null, schema: 'spec-driven' });
  });

  it('does not mistake a folder that only mentions openspec', () => {
    expect(findRoot(path.join(FIXTURES, 'not-openspec'))).toBeNull();
    expect(findRoot(path.join(FIXTURES, 'does-not-exist'))).toBeNull();
    expect(findRoot('')).toBeNull();
  });

  it('needs config.yaml, changes/ or specs/ inside openspec/', () => {
    const dir = copyFixture('not-openspec');
    temps.push(dir);
    fs.mkdirSync(path.join(dir, 'openspec'));
    expect(findRoot(dir)).toBeNull();
    fs.mkdirSync(path.join(dir, 'openspec', 'changes'));
    expect(findRoot(dir)).toMatchObject({ storeId: null, schema: null });
  });
});

describe('changeOfPath', () => {
  it('maps file events to their change', () => {
    expect(changeOfPath('changes\\harden-auth\\tasks.md')).toBe('harden-auth');
    expect(changeOfPath('changes/archive/2026-11-30-add-profile-photo/verify.md')).toBe('2026-11-30-add-profile-photo');
    expect(changeOfPath('changes/archive')).toBeNull();
    expect(changeOfPath('specs/auth/spec.md')).toBeNull();
    expect(changeOfPath(null)).toBeNull();
  });
});

describe('OpenSpecDetector', () => {
  it('caches the info per scope, counts active changes and adds the CLI', () => {
    const detector = new OpenSpecDetector({ onChange: () => undefined, cli: () => ({ found: true, version: '2.3.0', path: 'x', error: null }) });
    detectors.push(detector);
    const store = detector.info({ id: 's1', path: path.join(FIXTURES, 'tdd-store') });
    expect(store).toMatchObject({ storeId: 'fixture-store', schema: 'tdd-workflow', activeChanges: 2, cli: { version: '2.3.0' } });
    expect(detector.info({ id: 's2', path: path.join(FIXTURES, 'default-schema') })).toMatchObject({ storeId: null, activeChanges: 1 });
    expect(detector.info({ id: 's3', path: path.join(FIXTURES, 'not-openspec') })).toBeNull();
    expect(detector.watching('s1')).toBe('watch');
    expect(detector.watching('s3')).toBeNull();
    detector.remove('s1');
    expect(detector.watching('s1')).toBeNull();
  });

  it('reports a burst of file events once, with the change, and re-detects', async () => {
    const dir = copyFixture('tdd-store');
    temps.push(dir);
    const events: Array<string | null> = [];
    const detector = new OpenSpecDetector({ onChange: (_scope, change) => events.push(change), debounceMs: 150 });
    detectors.push(detector);
    expect(detector.info({ id: 'w', path: dir })!.activeChanges).toBe(2);
    // macOS can deliver events for the fixture that was just copied after the watcher starts: let them pass first.
    await sleep(process.platform === 'darwin' ? 1200 : 100);
    events.length = 0;
    const tasks = path.join(dir, 'openspec/changes/harden-auth/tasks.md');
    fs.appendFileSync(tasks, '- [ ] 4.1 one more\n');
    fs.appendFileSync(tasks, '- [ ] 4.2 and another\n');
    await until(() => events.length > 0);
    await sleep(300);
    expect(events).toEqual(['harden-auth']);
    fs.mkdirSync(path.join(dir, 'openspec/changes/new-one'));
    await until(() => events.length > 1);
    expect(detector.info({ id: 'w', path: dir })!.activeChanges).toBe(3);
  });

  it('falls back to polling and still notices changes', async () => {
    const dir = copyFixture('tdd-store');
    temps.push(dir);
    const events: Array<string | null> = [];
    const detector = new OpenSpecDetector({ onChange: (_scope, change) => events.push(change), useWatch: false, pollMs: 50, debounceMs: 20 });
    detectors.push(detector);
    detector.info({ id: 'p', path: dir });
    expect(detector.watching('p')).toBe('poll');
    await sleep(20);
    fs.writeFileSync(path.join(dir, 'openspec/changes/harden-auth/notes.md'), '# notes\n');
    await until(() => events.length > 0);
    expect(events[0]).toBeNull();
  });

  it('forgets a folder that stops being a root', async () => {
    const dir = copyFixture('default-schema');
    temps.push(dir);
    const detector = new OpenSpecDetector({ onChange: () => undefined, missTtlMs: 0 });
    detectors.push(detector);
    expect(detector.info({ id: 'g', path: dir })).not.toBeNull();
    detector.dispose();
    fs.rmSync(path.join(dir, 'openspec'), { recursive: true, force: true });
    detector.invalidate('g');
    expect(detector.info({ id: 'g', path: dir })).toBeNull();
    expect(detector.watching('g')).toBeNull();
  });
});
