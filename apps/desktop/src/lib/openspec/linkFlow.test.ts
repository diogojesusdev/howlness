import { describe, expect, it } from 'vitest';
import { linkDotId, linkDotOf, linkPairInput, linkPairLabel, linkTargetsOf, type LinkDot } from './linkFlow';

const dots: LinkDot[] = [
  { lane: 'equipment-planning-ui', env: 'local', service: 'equipment-planning-ui', label: 'planning-ui' },
  { lane: 'equipment-planning-ui', env: 'k8s', service: 'equipment-planning-ui-fe', label: 'planning-ui-fe' },
  { lane: 'equipment-aggregator', env: 'local', service: 'equipment-aggregator', label: 'aggregator' },
  { lane: 'equipment-aggregator', env: 'k8s', service: 'equipment-aggregator-fe', label: 'aggregator-fe' },
];

describe('link dots', () => {
  it('round-trip the graph id of a lane\'s Link dot, and leave other ids alone', () => {
    expect(linkDotId({ lane: 'equipment-planning-ui', env: 'k8s' })).toBe('equipment-planning-ui:Link:k8s');
    expect(linkDotOf('equipment-planning-ui:Link:k8s')).toEqual({ lane: 'equipment-planning-ui', env: 'k8s' });
    expect(linkDotOf('equipment-planning-ui:Link:local')).toEqual({ lane: 'equipment-planning-ui', env: 'local' });
    expect(linkDotOf('equipment-planning-ui:Commit')).toBeNull();
    expect(linkDotOf('trunk:Apply')).toBeNull();
    expect(linkDotOf(null)).toBeNull();
  });

  it('targets the other lanes\' services of the same environment only: local to local, K8S to K8S', () => {
    const local = linkTargetsOf({ lane: 'equipment-planning-ui', env: 'local' }, dots);
    expect(local.map((dot) => dot.service)).toEqual(['equipment-aggregator']);
    const k8s = linkTargetsOf({ lane: 'equipment-planning-ui', env: 'k8s' }, dots);
    expect(k8s.map((dot) => dot.service)).toEqual(['equipment-aggregator-fe']);
    // A lane never links to itself, and a lane with no service of that environment is no target.
    expect(linkTargetsOf({ lane: 'equipment-aggregator', env: 'local' }, dots).map((dot) => dot.lane)).toEqual(['equipment-planning-ui']);
    expect(linkTargetsOf({ lane: 'equipment-planning-ui', env: 'local' }, dots.filter((dot) => dot.lane !== 'equipment-aggregator'))).toEqual([]);
  });

  it('sends the link-services payload with the services\' own names and the hint only when typed', () => {
    const [from, to] = dots as [LinkDot, LinkDot];
    expect(linkPairInput(from, dots[2]!, '')).toEqual({ kind: 'link-services', from: 'equipment-planning-ui', to: 'equipment-aggregator' });
    expect(linkPairInput(from, dots[2]!, '  app.config.ts API  ')).toEqual({
      kind: 'link-services', from: 'equipment-planning-ui', to: 'equipment-aggregator', note: 'app.config.ts API',
    });
    expect(linkPairLabel(from, dots[2]!)).toBe('planning-ui → aggregator');
  });
});
