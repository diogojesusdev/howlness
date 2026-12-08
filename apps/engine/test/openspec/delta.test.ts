import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { deltaChanges, parseRequirements } from '../../src/features/openspec/delta.js';
import { FIXTURES } from './fixtures.js';

// Ported from MAI Workstation test/specDelta.test.js (the file-listing and
// text-diff parts moved to changes.test.ts and the UI's textDiff.test.ts).

const MAIN = `# Pricing

## Requirements

### Requirement: Price display
The system SHALL show the net price.

#### Scenario: Net price
- **WHEN** a profile opens
- **THEN** the net price shows

### Requirement: Rounding
Prices SHALL be rounded to two decimals.

### Requirement: Legacy export
The system SHALL export CSV.

### Requirement: Untouched
Nothing changes here.
`;

const DELTA = `## ADDED Requirements

### Requirement: Gross price
The system SHALL show the gross price.

## MODIFIED Requirements

### Requirement: Price display
The system SHALL show the net and gross price.

#### Scenario: Net price
- **WHEN** a profile opens
- **THEN** the net price shows

## REMOVED Requirements

### Requirement: Legacy export
**Reason**: Replaced by the report download.

## RENAMED Requirements

- FROM: \`### Requirement: Rounding\`
- TO: \`### Requirement: Decimal rounding\`

## MODIFIED Requirements

### Requirement: Ghost
Not in the main spec.
`;

describe('parseRequirements', () => {
  it('splits at requirement headings, scenarios included, ignoring fenced headings', () => {
    const reqs = parseRequirements('## Requirements\n### Requirement: A\ntext\n```\n### Requirement: fake\n```\n### Requirement: B\nmore\n');
    expect(reqs.map((req) => req.name)).toEqual(['A', 'B']);
    expect(reqs[0]!.text).toMatch(/fake/);
    expect(reqs[0]!.section).toBe('Requirements');
  });
});

describe('deltaChanges', () => {
  it('compares a delta with its main spec requirement by requirement', () => {
    const { changes, unchanged, parsed } = deltaChanges(DELTA, MAIN);
    expect(parsed).toBe(true);
    expect(changes.map((change) => `${change.kind}:${change.name}`)).toEqual([
      'renamed:Decimal rounding', 'removed:Legacy export', 'modified:Price display', 'modified:Ghost', 'added:Gross price',
    ]);
    const modified = changes.find((change) => change.name === 'Price display')!;
    expect(modified.before).toMatch(/net price\./);
    expect(modified.after).toMatch(/net and gross/);
    expect(changes.find((change) => change.name === 'Ghost')!.missing).toBe(true);
    expect(changes.find((change) => change.kind === 'removed')!.reason).toBe('Replaced by the report download.');
    expect(changes.find((change) => change.kind === 'renamed')!.from).toBe('Rounding');
    expect(unchanged).toBe(1);
  });

  it('treats a delta without a main spec as all new', () => {
    const { changes } = deltaChanges('## ADDED Requirements\n### Requirement: New\nBody\n', null);
    expect(changes.map((change) => [change.kind, change.before])).toEqual([['added', null]]);
  });

  it('flags an ADDED requirement the main spec already has', () => {
    const { changes } = deltaChanges('## ADDED Requirements\n### Requirement: Rounding\nAgain\n', MAIN);
    expect(changes[0]!.exists).toBe(true);
  });

  it('says when nothing could be parsed', () => {
    expect(deltaChanges('# Just notes\n\nNo sections here.', MAIN).parsed).toBe(false);
  });

  it('reads the harden-auth fixture delta: one of each kind against the auth spec', () => {
    const delta = fs.readFileSync(path.join(FIXTURES, 'tdd-store/openspec/changes/harden-auth/specs/auth/spec.md'), 'utf8');
    const main = fs.readFileSync(path.join(FIXTURES, 'tdd-store/openspec/specs/auth/spec.md'), 'utf8');
    const { changes, unchanged } = deltaChanges(delta, main);
    expect(changes.map((change) => `${change.kind}:${change.name}`)).toEqual([
      'renamed:Sign out', 'removed:Session timeout', 'modified:Login', 'added:Password reset',
    ]);
    expect(changes.some((change) => change.missing)).toBe(false);
    expect(unchanged).toBe(0);
  });
});
