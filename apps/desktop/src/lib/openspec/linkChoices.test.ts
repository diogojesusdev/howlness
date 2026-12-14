import { describe, expect, it } from 'vitest';
import type { LocalEnvLink, LocalEnvService } from '@howlness/protocol';
import { linkRows } from './linkChoices';

const service = (name: string, extra: Partial<LocalEnvService> = {}) => ({ name, remote: false, port: null, url: '', status: 'stopped', ...extra }) as LocalEnvService;
const link = (id: number, to: string, extra: Partial<LocalEnvLink> = {}) => ({
  id, type: 'file', from: 'planning-ui', to, setting: 'API base', key: 'API_URL', value: '', unlinkValue: null, file: 'C:/ui/.env', repo: null,
  status: 'unlinked', detail: 'API_URL = x', canToggle: true, canUnlink: true, toRemote: false, namespace: null, configmap: null, checkedAt: null,
  auto: false, hasCheck: false, checkFailed: false, ...extra,
}) as LocalEnvLink;

const services = [
  service('aggregator', { port: 8081, url: 'http://localhost:8081' }),
  service('aggregator-ft-127965', { remote: true, url: 'https://agg-ft.example' }),
];

describe('linkRows', () => {
  it('turns links that write the same setting into one choice of local and remote targets', () => {
    const rows = linkRows([
      link(0, 'aggregator', { value: 'http://localhost:8081', status: 'linked' }),
      link(1, 'aggregator-ft-127965', { value: 'https://agg-ft.example' }),
    ], services);
    expect(rows).toHaveLength(1);
    const row = rows[0]!;
    if (row.kind !== 'choice') throw new Error('expected a choice');
    expect(row.dependency).toBe('aggregator');
    expect(row.targets.map((target) => [target.label, target.address])).toEqual([
      ['Local :8081', 'http://localhost:8081'],
      ['ft-127965', 'https://agg-ft.example'],
    ]);
    expect(row.selected?.link.id).toBe(0);
  });

  it('keeps links to other keys or files, cluster links and detected links as rows of their own', () => {
    const rows = linkRows([
      link(0, 'aggregator', { value: 'http://localhost:8081' }),
      link(1, 'aggregator-ft-127965', { key: 'OTHER_URL' }),
      link(2, 'aggregator-ft-127965', { type: 'configmap', file: null, canToggle: false }),
      link('auto:planning-ui>aggregator' as never, 'aggregator', { auto: true, canToggle: false, key: '' }),
    ], services);
    expect(rows.map((row) => row.kind)).toEqual(['single', 'single', 'single', 'single']);
    expect(rows[0]!.kind === 'single' && rows[0]!.target?.label).toBe('Local :8081');
  });

  it('selects nothing when the setting holds a value none of the targets write', () => {
    const rows = linkRows([link(0, 'aggregator-ft-1'), link(1, 'aggregator-ft-2')], [service('aggregator-ft-1', { remote: true }), service('aggregator-ft-2', { remote: true })]);
    const row = rows[0]!;
    if (row.kind !== 'choice') throw new Error('expected a choice');
    expect(row.dependency).toBe('aggregator-ft');
    expect(row.targets.map((target) => target.label)).toEqual(['1', '2']);
    expect(row.selected).toBeNull();
  });
});
