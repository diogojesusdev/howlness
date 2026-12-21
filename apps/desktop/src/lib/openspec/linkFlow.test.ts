import { describe, expect, it } from 'vitest';
import { linkAimsOf, linkDotId, linkDotOf, linkDragHint, linkMissingAction, linkMissingOf, linkMissingText, linkPairInput, linkPairLabel, linkStageOf, linkStageOff, linkTargetsOf, type LinkDot } from './linkFlow';

const dots: LinkDot[] = [
  { lane: 'widget-planning-ui', env: 'local', service: 'widget-planning-ui', label: 'planning-ui' },
  { lane: 'widget-planning-ui', env: 'k8s', service: 'widget-planning-ui-fe', label: 'planning-ui-fe' },
  { lane: 'widget-aggregator', env: 'local', service: 'widget-aggregator', label: 'aggregator' },
  { lane: 'widget-aggregator', env: 'k8s', service: 'widget-aggregator-fe', label: 'aggregator-fe' },
];

describe('link dots', () => {
  it('round-trip the graph id of a lane\'s Link half, and leave other ids alone', () => {
    expect(linkDotId({ lane: 'widget-planning-ui', env: 'k8s' })).toBe('widget-planning-ui:Link:k8s');
    expect(linkDotOf('widget-planning-ui:Link:k8s')).toEqual({ lane: 'widget-planning-ui', env: 'k8s' });
    expect(linkDotOf('widget-planning-ui:Link:local')).toEqual({ lane: 'widget-planning-ui', env: 'local' });
    expect(linkDotOf('widget-planning-ui:Commit')).toBeNull();
    expect(linkDotOf('trunk:Apply')).toBeNull();
    expect(linkDotOf(null)).toBeNull();
  });

  it('targets the other lanes\' services of the same environment only: local to local, K8s to K8s', () => {
    const local = linkTargetsOf({ lane: 'widget-planning-ui', env: 'local' }, dots);
    expect(local.map((dot) => dot.service)).toEqual(['widget-aggregator']);
    const k8s = linkTargetsOf({ lane: 'widget-planning-ui', env: 'k8s' }, dots);
    expect(k8s.map((dot) => dot.service)).toEqual(['widget-aggregator-fe']);
    // A lane never links to itself, and a lane with no service of that environment is no target.
    expect(linkTargetsOf({ lane: 'widget-aggregator', env: 'local' }, dots).map((dot) => dot.lane)).toEqual(['widget-planning-ui']);
    expect(linkTargetsOf({ lane: 'widget-planning-ui', env: 'local' }, dots.filter((dot) => dot.lane !== 'widget-aggregator'))).toEqual([]);
  });

  it('hints that a link is made by dragging from one dot to another', () => {
    expect(linkDragHint('local')).toBe("Drag onto another lane's Local to link");
    expect(linkDragHint('k8s')).toBe("Drag onto another lane's K8s to link");
    // A lane env.json lists no service for says so before the drag instead of promising a link.
    expect(linkDragHint('local', false)).toBe("No Local service in env.json yet: drag onto another lane's Local to draft the runbook");
    expect(linkDragHint('k8s', false)).toBe("No K8s service in env.json yet: drag onto another lane's K8s to draft the runbook");
  });

  it('sends the link-services payload with the services\' own names', () => {
    const [from, to] = dots as [LinkDot, LinkDot];
    expect(linkPairInput(from, dots[2]!)).toEqual({ kind: 'link-services', from: 'widget-planning-ui', to: 'widget-aggregator' });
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

describe('dropping a Link half with no service in env.json', () => {
  const localUi = dots.find((dot) => dot.lane === 'widget-planning-ui' && dot.env === 'local')!;
  const localApi = dots.find((dot) => dot.lane === 'widget-aggregator' && dot.env === 'local')!;
  const noK8s = dots.filter((dot) => dot.env === 'local');

  it("aims at every other lane's half of the same environment, service or not", () => {
    expect(linkAimsOf({ lane: 'widget-planning-ui', env: 'k8s' }, ['widget-planning-ui', 'widget-aggregator', 'widget-billing'])).toEqual([
      { lane: 'widget-aggregator', env: 'k8s' },
      { lane: 'widget-billing', env: 'k8s' },
    ]);
    expect(linkAimsOf({ lane: 'widget-planning-ui', env: 'k8s' }, ['widget-planning-ui'])).toEqual([]);
  });

  it('lists the lanes missing a service, the lane dropped on first, and nothing when both have one', () => {
    expect(linkMissingOf(localUi, localApi, dots)).toEqual([]);
    expect(linkMissingOf({ lane: localUi.lane, env: 'k8s' }, { lane: localApi.lane, env: 'k8s' }, noK8s)).toEqual([
      { lane: localApi.lane, env: 'k8s' },
      { lane: localUi.lane, env: 'k8s' },
    ]);
    // Only the target is missing: drafting its runbook is all the pair needs.
    expect(linkMissingOf({ lane: localUi.lane, env: 'k8s' }, { lane: localApi.lane, env: 'k8s' }, [dots[1]!])).toEqual([
      { lane: localApi.lane, env: 'k8s' },
    ]);
    // Only the source is missing.
    expect(linkMissingOf({ lane: localUi.lane, env: 'k8s' }, { lane: localApi.lane, env: 'k8s' }, [dots[3]!])).toEqual([
      { lane: localUi.lane, env: 'k8s' },
    ]);
    // Across environments or on the same lane is not a link pair at all.
    expect(linkMissingOf(localUi, dots[1]!, noK8s)).toEqual([]);
    expect(linkMissingOf(localUi, { lane: localUi.lane, env: 'local' }, dots)).toEqual([]);
  });

  it('explains the missing service and names the draft action', () => {
    expect(linkMissingText('k8s', 'aggregator'))
      .toBe('aggregator has no K8s service in env.json yet. Draft its K8s runbook to add it, then link again.');
    expect(linkMissingText('local', 'planning-ui', 'aggregator'))
      .toBe("Neither lane has a Local service in env.json yet. Draft planning-ui's Local runbook first, then aggregator's.");
    expect(linkMissingAction('k8s')).toBe('Draft K8s runbook');
    expect(linkMissingAction('local')).toBe('Draft Local runbook');
  });
});
