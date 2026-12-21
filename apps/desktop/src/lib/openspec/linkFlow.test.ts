import { describe, expect, it } from 'vitest';
import { linkDotId, linkDotOf, linkDragHint, linkPairInput, linkPairLabel, linkStageOf, linkStageOff, linkTargetsOf, type LinkDot } from './linkFlow';

const dots: LinkDot[] = [
  { lane: 'equipment-planning-ui', env: 'local', service: 'equipment-planning-ui', label: 'planning-ui' },
  { lane: 'equipment-planning-ui', env: 'k8s', service: 'equipment-planning-ui-fe', label: 'planning-ui-fe' },
  { lane: 'equipment-aggregator', env: 'local', service: 'equipment-aggregator', label: 'aggregator' },
  { lane: 'equipment-aggregator', env: 'k8s', service: 'equipment-aggregator-fe', label: 'aggregator-fe' },
];

describe('link dots', () => {
  it('round-trip the graph id of a lane\'s Link half, and leave other ids alone', () => {
    expect(linkDotId({ lane: 'equipment-planning-ui', env: 'k8s' })).toBe('equipment-planning-ui:Link:k8s');
    expect(linkDotOf('equipment-planning-ui:Link:k8s')).toEqual({ lane: 'equipment-planning-ui', env: 'k8s' });
    expect(linkDotOf('equipment-planning-ui:Link:local')).toEqual({ lane: 'equipment-planning-ui', env: 'local' });
    expect(linkDotOf('equipment-planning-ui:Commit')).toBeNull();
    expect(linkDotOf('trunk:Apply')).toBeNull();
    expect(linkDotOf(null)).toBeNull();
  });

  it('targets the other lanes\' services of the same environment only: local to local, K8s to K8s', () => {
    const local = linkTargetsOf({ lane: 'equipment-planning-ui', env: 'local' }, dots);
    expect(local.map((dot) => dot.service)).toEqual(['equipment-aggregator']);
    const k8s = linkTargetsOf({ lane: 'equipment-planning-ui', env: 'k8s' }, dots);
    expect(k8s.map((dot) => dot.service)).toEqual(['equipment-aggregator-fe']);
    // A lane never links to itself, and a lane with no service of that environment is no target.
    expect(linkTargetsOf({ lane: 'equipment-aggregator', env: 'local' }, dots).map((dot) => dot.lane)).toEqual(['equipment-planning-ui']);
    expect(linkTargetsOf({ lane: 'equipment-planning-ui', env: 'local' }, dots.filter((dot) => dot.lane !== 'equipment-aggregator'))).toEqual([]);
  });

  it('hints that a link is made by dragging from one dot to another', () => {
    expect(linkDragHint('local')).toBe("Drag onto another lane's Local to link");
    expect(linkDragHint('k8s')).toBe("Drag onto another lane's K8s to link");
  });

  it('sends the link-services payload with the services\' own names', () => {
    const [from, to] = dots as [LinkDot, LinkDot];
    expect(linkPairInput(from, dots[2]!)).toEqual({ kind: 'link-services', from: 'equipment-planning-ui', to: 'equipment-aggregator' });
    expect(linkPairLabel(from, dots[2]!)).toBe('planning-ui → aggregator');
  });
});

describe('the stage a link pair needs', () => {
  const local = (lane: string): LinkDot => ({ lane, env: 'local', service: lane, label: lane });
  const cluster = (lane: string): LinkDot => ({ lane, env: 'k8s', service: `${lane}-fe`, label: `${lane}-fe` });

  it('picks the Local env stage for two local services and the K8s env stage when a cluster service is involved', () => {
    expect(linkStageOf(local('ui'), local('api'))).toBe('Local env');
    expect(linkStageOf(local('ui'), cluster('api'))).toBe('K8s env');
    expect(linkStageOf(cluster('ui'), local('api'))).toBe('K8s env');
    expect(linkStageOf(cluster('ui'), cluster('api'))).toBe('K8s env');
  });

  it('says which stage is off and where to turn it on, and stays quiet when the stage is on', () => {
    const stages = ['Propose', 'Apply', 'Local env', 'K8s env'];
    expect(linkStageOff(local('ui'), local('api'), stages)).toBeNull();
    expect(linkStageOff(local('ui'), cluster('api'), stages)).toBeNull();
    expect(linkStageOff(local('ui'), local('api'), ['Propose', 'Apply', 'K8s env']))
      .toBe('The Local env stage is off: turn it on in Settings → OpenSpec → Optional stages to link these services.');
    expect(linkStageOff(local('ui'), cluster('api'), ['Propose', 'Apply', 'Local env']))
      .toBe('The K8s env stage is off: turn it on in Settings → OpenSpec → Optional stages to link these services.');
    // A stage tagged under its old name still counts as the renamed stage.
    expect(linkStageOff(local('ui'), cluster('api'), ['Feature env'])).toBeNull();
  });
});
