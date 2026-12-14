import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { changeDigest } from '../../src/features/openspec/digest.js';
import { checkIssueOf, cleanManifest, LocalEnvs, runCheckScript, scanReferences, scriptRunner, type LocalEnvDeps } from '../../src/env/localenv.js';
import { envGuidance, openspecGuidance, changeMasterInstruction } from '../../src/features/openspec/prompt.js';
import { clusterLinkStep, linkServicesStep, refreshClusterStep } from '../../src/features/openspec/remote-env.js';
import { tempDir } from '../helpers/tmp.js';

/** MAI's links guessed from the code, the cluster-link check scripts and the Feature env session prompts. */

let dir = '';
let repoDir = '';
let now = 1_000_000;
let scripts: string[];
let output: { code: number | null; stdout: string; stderr: string };
const open = new Set<number>();

const write = (data: unknown) => fs.writeFileSync(path.join(dir, 'env.json'), JSON.stringify(data));

function envs(extra: Partial<LocalEnvDeps> = {}): LocalEnvs {
  return new LocalEnvs({
    portOpen: async (port) => open.has(port),
    healthy: async () => false,
    gitIgnored: async () => true,
    kubectl: async () => ({ code: 1, stdout: '', stderr: 'no cluster in tests' }),
    runScript: async (file) => {
      scripts.push(path.basename(file));
      return output;
    },
    now: () => now,
    ...extra,
  });
}

beforeEach(() => {
  dir = tempDir('localenv-parity-');
  repoDir = tempDir('localenv-parity-repo-');
  scripts = [];
  output = { code: 0, stdout: 'https://ft.example.com/api\n', stderr: '' };
  now = 1_000_000;
  open.clear();
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(repoDir, { recursive: true, force: true });
});

describe('scanReferences', () => {
  it('finds the first file that names a target and the first that names its localhost address', async () => {
    fs.mkdirSync(path.join(repoDir, 'src'));
    fs.mkdirSync(path.join(repoDir, 'node_modules'));
    fs.writeFileSync(path.join(repoDir, 'src', 'api.ts'), "const base = 'http://dev.example/equipment-aggregator';\n");
    fs.writeFileSync(path.join(repoDir, '.env.local'), 'AGG=http://localhost:8081/api\n');
    fs.writeFileSync(path.join(repoDir, 'node_modules', 'skip.js'), 'equipment-aggregator localhost:8081');
    fs.writeFileSync(path.join(repoDir, 'logo.png'), 'equipment-aggregator');
    const found = await scanReferences(repoDir, [
      { key: 'agg', name: 'equipment aggregator', port: 8081 },
      { key: 'other', name: 'billing', port: 9000 },
    ]);
    expect(found.agg!.mention).toMatch(/api\.ts$|\.env\.local$/);
    expect(found.agg!.local).toBe(path.join(repoDir, '.env.local'));
    expect(found.other).toEqual({ mention: null, local: null });
  });

  it('does not take a longer port for the target port, and a depth of 0 reads only the folder itself', async () => {
    fs.mkdirSync(path.join(repoDir, 'sub'));
    fs.writeFileSync(path.join(repoDir, 'a.json'), '{"u":"localhost:80810"}');
    fs.writeFileSync(path.join(repoDir, 'sub', 'b.json'), '{"u":"localhost:8081"}');
    expect((await scanReferences(repoDir, [{ key: 'x', name: 'x', port: 8081 }])).x!.local).toBe(path.join(repoDir, 'sub', 'b.json'));
    expect((await scanReferences(repoDir, [{ key: 'x', name: 'x', port: 8081 }], { depth: 0 })).x!.local).toBeNull();
  });
});

describe('links detected in the code', () => {
  const services = [
    { name: 'ui', repo: 'org/ui', port: 4200 },
    { name: 'api', repo: 'org/api', port: 8081 },
  ];

  it('shows a call that names the other service on localhost as linked, and one that only mentions it as not linked', async () => {
    fs.writeFileSync(path.join(repoDir, 'proxy.conf.json'), '{"/api": {"target": "http://localhost:8081"}}');
    write({ services });
    const status = await envs().status('k', 'c', dir, [{ dir: repoDir, repo: 'org/ui' }]);
    expect(status.links).toHaveLength(1);
    expect(status.links[0]).toMatchObject({ id: 'auto:ui>api', auto: true, from: 'ui', to: 'api', status: 'linked', canToggle: false, canUnlink: false });
    expect(status.links[0]!.detail).toBe('proxy.conf.json names api on localhost:8081');

    fs.writeFileSync(path.join(repoDir, 'proxy.conf.json'), '{"/api": {"target": "https://dev.example/api"}}');
    now += 31_000;
    const mentioned = await envs().status('k', 'c', dir, [{ dir: repoDir, repo: 'org/ui' }]);
    expect(mentioned.links[0]).toMatchObject({ status: 'unlinked' });
    expect(mentioned.links[0]!.detail).toMatch(/refers to api, nothing points it to localhost:8081/);
  });

  it('counts a script of the env folder that routes to the service, but never env.json or secrets', async () => {
    fs.writeFileSync(path.join(repoDir, 'app.ts'), "fetch('/api/x'); // api\n");
    fs.writeFileSync(path.join(dir, 'route.ps1'), 'Start-Proxy -To localhost:8081');
    fs.writeFileSync(path.join(dir, 'secrets.local.json'), '{"u":"localhost:8081"}');
    write({ services });
    const status = await envs().status('k', 'c', dir, [{ dir: repoDir, repo: 'org/ui' }]);
    expect(status.links[0]).toMatchObject({ status: 'linked' });
    expect(status.links[0]!.detail).toBe('route.ps1 sends the calls to api on localhost:8081');
  });

  it('skips a pair env.json already declares, and services without a checkout', async () => {
    fs.writeFileSync(path.join(repoDir, 'a.ts'), 'api localhost:8081');
    write({ services, links: [{ from: 'ui', to: 'api', file: path.join(repoDir, '.env.local'), key: 'API', value: 'http://localhost:8081' }] });
    const declared = await envs().status('k', 'c', dir, [{ dir: repoDir, repo: 'org/ui' }]);
    expect(declared.links.map((link) => link.id)).toEqual([0]);
    write({ services });
    expect((await envs().status('k', 'c2', dir, [])).links).toEqual([]);
  });
});

describe('check scripts of cluster links', () => {
  const link = { from: 'ft-ui', to: 'ft-api', type: 'configmap', namespace: 'ns', configmap: 'ui', key: 'API', value: 'https://ft.example.com/api', unlinkValue: 'https://dev.example.com/api', check: 'check-ft-ui-ft-api.js' };

  const withScript = (extra: Record<string, unknown> = {}) => {
    fs.writeFileSync(path.join(dir, 'check-ft-ui-ft-api.js'), 'console.log("x")');
    write({ services: [], links: [{ ...link, ...extra }] });
  };

  it('keeps the check field and reads the state live, without a session', async () => {
    expect(cleanManifest({ services: [], links: [link] }).links[0]).toMatchObject({ check: 'check-ft-ui-ft-api.js' });
    withScript({ state: 'unlinked', current: 'old', checkedAt: '2026-12-01T00:00:00Z' });
    const env = envs();
    const first = await env.status('k', 'c', dir, []);
    // Nothing yet: the status never waits for the cluster and shows the recorded reading meanwhile.
    expect(first.links[0]).toMatchObject({ hasCheck: true, status: 'unlinked' });
    await env.act('k', dir, [], { action: 'check' });
    const second = await env.status('k', 'c', dir, []);
    expect(second.links[0]).toMatchObject({ hasCheck: true, checkFailed: false, status: 'linked' });
    expect(second.links[0]!.detail).toMatch(/API = https:\/\/ft\.example\.com\/api in ns\/ui \(read 1970-01-01/);
    expect(new Set(scripts)).toEqual(new Set(['check-ft-ui-ft-api.js']));
  });

  it('runs a script again only after a minute, or when asked', async () => {
    withScript();
    const env = envs();
    await env.status('k', 'c', dir, []);
    await env.act('k', dir, [], { action: 'check' });
    scripts.length = 0;
    await env.status('k', 'c', dir, []);
    expect(scripts).toEqual([]);
    now += 61_000;
    await env.status('k', 'c', dir, []);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(scripts).toEqual(['check-ft-ui-ft-api.js']);
  });

  it('says the state is unknown, not the recorded one, when the script fails', async () => {
    withScript({ state: 'linked', current: 'https://ft.example.com/api', checkedAt: '2026-12-01T00:00:00Z' });
    output = { code: 1, stdout: '', stderr: 'kubectl: not logged in' };
    const env = envs();
    await env.act('k', dir, [], { action: 'check' });
    const status = await env.status('k', 'c', dir, []);
    expect(status.links[0]).toMatchObject({ status: 'unknown', checkFailed: true });
    expect(status.links[0]!.detail).toMatch(/cannot read the cluster now \(kubectl: not logged in\).*Last recorded by a session: linked at 2026-12-01/);
  });

  it('runs only a .ps1, .sh or .js file inside the env folder, and reports a timeout, silence and a missing file', async () => {
    const deps = { runScript: async () => output, now: () => now };
    fs.writeFileSync(path.join(dir, 'ok.sh'), 'echo x');
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'x');
    expect(await runCheckScript(dir, '../escape.sh', deps)).toMatchObject({ error: expect.stringMatching(/outside the environment folder/) });
    expect(await runCheckScript(dir, 'notes.txt', deps)).toMatchObject({ error: expect.stringMatching(/must be a \.ps1, \.sh or \.js/) });
    expect(await runCheckScript(dir, 'gone.sh', deps)).toMatchObject({ error: 'gone.sh does not exist' });
    output = { code: null, stdout: '', stderr: '' };
    expect(await runCheckScript(dir, 'ok.sh', deps)).toMatchObject({ error: 'timed out after 30s' });
    output = { code: 0, stdout: '\n\n', stderr: '' };
    expect(await runCheckScript(dir, 'ok.sh', deps)).toMatchObject({ error: 'printed nothing' });
    output = { code: 0, stdout: '\n  value-1  \nvalue-2\n', stderr: '' };
    expect(await runCheckScript(dir, 'ok.sh', deps)).toMatchObject({ current: 'value-1' });
    expect(scriptRunner('x.ps1')?.[0]).toMatch(/powershell\.exe|pwsh/);
    expect(scriptRunner('x.exe')).toBeNull();
  });
});

describe('cluster links without a check script', () => {
  const link = { from: 'ft-ui', to: 'ft-api', type: 'configmap', namespace: 'ns', configmap: 'ui', key: 'API', value: 'https://ft.example.com/api', unlinkValue: 'https://dev.example.com/api', restart: 'deployment/ft-ui', state: 'linked', checkedAt: '2026-12-01T00:00:00Z' };
  let calls: string[][];
  let map: { code: number | null; stdout: string; stderr: string };
  let pod: { code: number | null; stdout: string; stderr: string };
  const cm = (value: string) => ({ code: 0, stdout: JSON.stringify({ data: { API: value } }), stderr: '' });
  const reader = () => envs({
    kubectl: async (args) => {
      calls.push(args);
      return args[0] === 'exec' ? pod : map;
    },
  });
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

  beforeEach(() => {
    calls = [];
    map = cm('https://ft.example.com/api');
    pod = { code: 0, stdout: 'https://ft.example.com/api\n', stderr: '' };
    write({ services: [], links: [link] });
  });

  it('says an expired login is an expired login, with kubectl\'s log noise removed, and recovers after a retry', async () => {
    map = {
      code: 1,
      stdout: '',
      stderr: 'E1214 16:02:33.998994   46008 memcache.go:265] "Unhandled Error" err=<\n\tcouldn\'t get current server API group list: Get "https://oidc.example/api?timeout=15s": failed to refresh token: oauth2: cannot fetch token: 401 Unauthorized\n\tResponse: \n >\nE1214 16:02:34.248642   46008 memcache.go:265] "Unhandled Error" err=<\n\tcouldn\'t get current server API group list: Get "https://oidc.example/api?timeout=15s": failed to refresh token: oauth2: cannot fetch token: 401 Unauthorized\n >\n',
    };
    const env = reader();
    await env.act('k', dir, [], { action: 'check' });
    const failed = (await env.status('k', 'c', dir, [])).links[0]!;
    expect(failed).toMatchObject({ status: 'unknown', checkFailed: true, checkIssue: 'login' });
    expect(failed.detail).toMatch(/^cannot read the cluster now \(failed to refresh token: oauth2: cannot fetch token: 401 Unauthorized\): .*Log in to the cluster again, then retry\./);
    expect(failed.detail).not.toMatch(/memcache|Unhandled/);

    map = cm('https://ft.example.com/api');
    await env.act('k', dir, [], { action: 'check' });
    expect((await env.status('k', 'c', dir, [])).links[0]).toMatchObject({ status: 'linked', checkFailed: false, checkIssue: null });
  });

  it('tells a missing kubectl and a dead connection apart from a login problem', () => {
    expect(checkIssueOf('spawn kubectl ENOENT')).toBe('tool');
    expect(checkIssueOf('Unable to connect to the server: dial tcp 10.0.0.1:443: i/o timeout')).toBe('network');
    expect(checkIssueOf('kubectl timed out after 20s')).toBe('network');
    expect(checkIssueOf('the ConfigMap ns/ui has no key API')).toBe('other');
  });

  it('does not show a week old recorded "linked" as the state', async () => {
    now = Date.parse('2026-12-08T00:00:00Z');
    const env = reader();
    const first = await env.status('k', 'c', dir, []);
    expect(first.links[0]).toMatchObject({ status: 'unknown', hasCheck: true });
    expect(first.links[0]!.detail).toMatch(/reading the cluster….*Last recorded by a session: linked at 2026-12-01/);
    await settle();
    expect((await env.status('k', 'c', dir, [])).links[0]).toMatchObject({ status: 'linked', checkFailed: false });
  });

  it('reads the value the running pods have, not only the ConfigMap', async () => {
    pod = { code: 0, stdout: 'http://aggregator-dev.example.com\n', stderr: '' };
    const env = reader();
    await env.act('k', dir, [], { action: 'check' });
    const status = await env.status('k', 'c', dir, []);
    expect(status.links[0]).toMatchObject({ status: 'unlinked' });
    expect(status.links[0]!.detail).toMatch(/restart deployment\/ft-ui/);
    expect(calls.map((args) => args.slice(0, 2).join(' '))).toEqual(['get configmap', 'exec -n']);
  });

  it('falls back to the ConfigMap and says the pods were not checked', async () => {
    pod = { code: 1, stdout: '', stderr: 'forbidden' };
    const env = reader();
    await env.act('k', dir, [], { action: 'check' });
    const status = await env.status('k', 'c', dir, []);
    expect(status.links[0]).toMatchObject({ status: 'linked' });
    expect(status.links[0]!.detail).toMatch(/the running pods were not checked \(forbidden\)/);
  });

  it('is unknown when the cluster cannot be read, and does not retry before 5 minutes', async () => {
    map = { code: 1, stdout: '', stderr: 'oauth2: cannot fetch token: 401 Unauthorized' };
    const env = reader();
    await env.act('k', dir, [], { action: 'check' });
    expect((await env.status('k', 'c', dir, [])).links[0]).toMatchObject({ status: 'unknown', checkFailed: true });
    calls.length = 0;
    now += 120_000;
    await env.status('k', 'c', dir, []);
    await settle();
    expect(calls).toEqual([]);
    now += 200_000;
    await env.status('k', 'c', dir, []);
    await settle();
    expect(calls.length).toBe(1);
  });
});

describe('what agents are told about the environment', () => {
  const info = { root: '/store', storeId: null, schema: 'spec-driven', activeChanges: 1, cli: null };

  it('gives a tagged session the environment snapshot and the Local env next step, the change master the next-step hint', () => {
    expect(envGuidance('Local environment (a snapshot):\n- api · running')).toMatch(/- api · running\nUse this when the user asks how to run, test or call something locally/);
    expect(openspecGuidance(info, { change: 'add-x', stage: 'Apply' })).toMatch(/offer it as a next step[\s\S]*before you suggest committing, pushing or opening a pull request/);
    expect(changeMasterInstruction(info, 'add-x')).toMatch(/point out the "Local env" stage/);
  });

  it('stops a change after its Propose step unless the user asks for the code', () => {
    expect(changeMasterInstruction(info, 'add-x')).toMatch(/STOP BEFORE APPLY[\s\S]*Never start Apply/);
    expect(openspecGuidance(info, { change: 'add-x', stage: 'Propose' })).toMatch(/does not build it[\s\S]*The user starts Apply/);
    expect(openspecGuidance(info, { change: 'add-x', stage: 'Apply' })).not.toMatch(/The user starts Apply/);
  });

  it('puts the environment into the change digest, cut short', () => {
    const detail = { name: 'add-x', title: 'add-x', path: 'openspec/changes/add-x', archived: false, step: 'Apply', label: 'Apply', artifacts: [], actions: [], sessions: [], taskList: null, tasks: null, next: null, reviewOverride: false } as never;
    const text = changeDigest({ detail, checks: [], code: [], env: 'Local environment\n- api · running' });
    expect(text).toMatch(/Local environment\n- api · running/);
    expect(changeDigest({ detail, checks: [], code: [], env: `x${'y'.repeat(2000)}` })).toMatch(/y…\n/);
    expect(changeDigest({ detail, checks: [], code: [] })).not.toMatch(/Local environment/);
  });
});

describe('Feature env session prompts (MAI remoteEnv.js)', () => {
  const context = { change: 'add-x', branch: 'feature/add-x', envFolder: '/env/add-x' };
  const link = { from: 'ft-ui', to: 'ft-api', type: 'configmap' as const, namespace: 'ns', configmap: 'ui-config', key: 'API', value: 'https://ft/api', unlinkValue: 'https://dev/api', restart: 'deployment/ft-ui' };

  it('names the exact change of a link and of an unlink, the rules and where to record the result', () => {
    const linking = clusterLinkStep(context, link, 'link');
    expect(linking.title).toBe('Feature env: link ft-ui to ft-api');
    expect(linking.prompt).toMatch(/set the key "API" of the ConfigMap "ui-config" in the namespace "ns" to "https:\/\/ft\/api" \(the other value is "https:\/\/dev\/api"\), then restart deployment\/ft-ui/);
    expect(linking.prompt).toMatch(/Never touch production/);
    expect(linking.prompt).toMatch(/\/env\/add-x\/env\.json/);
    const unlinking = clusterLinkStep(context, link, 'unlink');
    expect(unlinking.title).toBe('Feature env: unlink ft-ui from ft-api');
    expect(unlinking.prompt).toMatch(/to "https:\/\/dev\/api" \(the other value is "https:\/\/ft\/api"\)/);
  });

  it('asks to save the current value first when a link has none to go back to', () => {
    expect(clusterLinkStep(context, { ...link, unlinkValue: '' }, 'link').prompt).toMatch(/Save the current value as "unlinkValue"/);
  });

  it('links two services by where they run: files for a local caller, a cluster setting for two feature services, nothing for a cluster caller of localhost', () => {
    const localUi = { name: 'ui', remote: false, namespace: null, deployment: null, url: 'http://localhost:4200', port: 4200 };
    const feature = { name: 'ft-api', remote: true, namespace: 'ns', deployment: 'api', url: 'https://ft/api', port: null };
    const ftUi = { ...feature, name: 'ft-ui', url: 'https://ft/' };
    const local = linkServicesStep(context, localUi, feature, [], 'look in environment.ts').prompt;
    expect(local).toMatch(/runs on this machine, so the link is a file setting[\s\S]*"value":"https:\/\/ft\/api"/);
    expect(local).toMatch(/My hint: look in environment\.ts/);
    expect(linkServicesStep(context, ftUi, feature, [link]).prompt).toMatch(/Both run in the cluster, so the link is a cluster setting[\s\S]*check-<from>-<to>\.ps1/);
    expect(linkServicesStep(context, ftUi, localUi).prompt).toMatch(/the cluster cannot reach localhost[\s\S]*Change nothing/);
    expect(linkServicesStep(context, ftUi, feature, [link]).prompt).toMatch(/env\.json already has a link for this pair \(cluster setting: key "API" of ConfigMap "ui-config"\)/);
    expect(linkServicesStep(context, localUi, feature).prompt).toMatch(/env\.json has no link for this pair yet/);
  });

  it('lists the cluster settings to read and changes nothing in the cluster', () => {
    const step = refreshClusterStep(context, [link]);
    expect(step.title).toBe('Feature env: read the cluster settings');
    expect(step.prompt).toMatch(/only reads the cluster: change nothing in it/);
    expect(step.prompt).toMatch(/- ft-ui → ft-api: key "API" of ConfigMap "ui-config" in "ns"; linked = "https:\/\/ft\/api", unlinked = "https:\/\/dev\/api"/);
  });
});
