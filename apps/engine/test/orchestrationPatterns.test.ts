import { describe, expect, it } from 'vitest';
import { COORDINATION_TAX, ORCHESTRATION_PATTERNS, ORCHESTRATION_PATTERN_IDS } from '@howlness/protocol';
import { BUILTIN_SKILLS, OPT_IN_SKILL_NAMES } from '../src/builtin.js';
import { orchestrationPatternsSkill } from '../src/orchestrationSkill.js';
import { copilotToolNames, harnessSections, ORCHESTRATION_GUIDANCE, RICH_GUIDANCE } from '../src/prompts.js';
import { capabilityDetail, type CapabilitySnapshot } from '../src/capabilities.js';

describe('orchestration-patterns built-in skill', () => {
  it('is a builtin available to every session (not opt-in), with a description that says when to use it', () => {
    const skill = BUILTIN_SKILLS.find((entry) => entry.name === 'orchestration-patterns');
    expect(skill).toBeTruthy();
    expect(skill!.optIn).toBeFalsy();
    expect(OPT_IN_SKILL_NAMES.has('orchestration-patterns')).toBe(false);
    expect(skill!.description).toMatch(/orchestration patterns/i);
    expect(skill!.description).toMatch(/howl-approach/);
    expect(skill!.description).toMatch(/announce it/i);
    expect(skill!.description).toMatch(/only when the choice is genuinely theirs|cost is significant/i);
  });

  it('is generated from the catalog: the coordination tax, every id, every explanation and the block syntax', () => {
    const content = orchestrationPatternsSkill();
    expect(BUILTIN_SKILLS.find((entry) => entry.name === 'orchestration-patterns')!.content).toBe(content);
    expect(content).toContain(COORDINATION_TAX);
    expect(content).toContain('```howl-approach');
    expect(content).toContain('pattern: builder-verifier');
    expect(content).toMatch(/Ask the user only when it is genuinely their call/i);
    expect(content).toMatch(/on your own judgement/i);
    expect(content).toMatch(/need no approval step/i);
    expect(content).toMatch(/only when it is genuinely their call/i);
    for (const id of ORCHESTRATION_PATTERN_IDS) expect(content).toContain(`\`${id}\``);
    for (const pattern of ORCHESTRATION_PATTERNS) {
      expect(content).toContain(pattern.what);
      expect(content).toContain(pattern.fits);
      expect(content).toContain(pattern.avoid);
      expect(content).toContain(pattern.how);
    }
  });

  it('teaches the final verbatim hand-off rule and the super-team composition recipe with no later-phase leftovers', () => {
    const content = orchestrationPatternsSkill();
    const verbatim = ORCHESTRATION_PATTERNS.find((pattern) => pattern.id === 'verbatim-instructions')!;
    expect(verbatim.how).toContain('instruction rule');
    expect(verbatim.how).toContain('not an automatic engine injection');
    expect(verbatim.how).toContain('quoted and attributed');
    expect(verbatim.how).toContain('The brief still stands on its own'.toLowerCase());
    expect(verbatim.how).toContain('parent session');
    expect(verbatim.how).toContain('attachments');
    expect(verbatim.how).toContain('paraphrase');
    const superTeam = ORCHESTRATION_PATTERNS.find((pattern) => pattern.id === 'super-team-loop')!;
    expect(superTeam.how).toContain('composition over the native');
    for (const stage of ['council-of-models', 'builder-verifier', 'best-of-n', 'specialist-reviewers']) {
      expect(superTeam.how, stage).toContain(stage);
    }
    expect(superTeam.how).toContain('ask the user first');
    expect(superTeam.how).toContain('APPROVE');
    expect(superTeam.how).toMatch(/no blocking/i);
    expect(superTeam.how).toContain('most expensive pattern');
    for (const pattern of ORCHESTRATION_PATTERNS) {
      expect(pattern.how, pattern.id).not.toMatch(/later phase/i);
      expect(pattern.how, pattern.id).not.toMatch(/today's tools/i);
    }
    expect(content).not.toMatch(/later phase/i);
    expect(content).not.toMatch(/still use today's tools/i);
    expect(content).not.toMatch(/still run with your existing tools/i);
    expect(content).toContain('verbatim-instructions` is an instruction rule');
    expect(content).toContain('super-team-loop` is the agent\'s composition recipe');
    expect(content).toContain('The user asked, verbatim: "…"');
    const skill = BUILTIN_SKILLS.find((entry) => entry.name === 'orchestration-patterns')!;
    expect(skill.description).toContain('instruction rule');
    expect(skill.description).toContain('composition recipe');
    expect(skill.description).not.toMatch(/still use today/i);
  });
});

describe('the shared prompt pointer', () => {
  it('is composed for every backend, PI and Copilot alike, and points at the skill and the block', () => {
    for (const backend of ['pi', 'copilot'] as const) {
      const text = harnessSections({ backend }).join('\n');
      expect(text).toContain(backend === 'pi' ? ORCHESTRATION_GUIDANCE : copilotToolNames(ORCHESTRATION_GUIDANCE));
      expect(text).toContain('orchestration-patterns');
      expect(text).toContain('howl-approach');
      expect(text).toMatch(/on your own judgement/i);
      expect(text).toMatch(/ask the user only when/i);
    }
    expect(ORCHESTRATION_GUIDANCE).not.toMatch(/never spawn|without their yes/i);
    expect(ORCHESTRATION_GUIDANCE).not.toContain('ask_user');
    expect(ORCHESTRATION_GUIDANCE).toContain('run_approach');
    expect(ORCHESTRATION_GUIDANCE).not.toContain("today's tools");
  });

  it('names the howl-approach block and its ids in the rich-block guidance', () => {
    expect(RICH_GUIDANCE).toContain('howl-approach');
    for (const id of ORCHESTRATION_PATTERN_IDS) expect(RICH_GUIDANCE).toContain(id);
    expect(RICH_GUIDANCE).toMatch(/pattern \(one of:/);
  });
});

describe('capability detail for skills', () => {
  it('gives the path of an enabled skill too, so a session that does not load the skill folders can still read it', () => {
    const snapshot: CapabilitySnapshot = {
      cli: [],
      skills: [
        { name: 'orchestration-patterns', origin: 'builtin', enabled: true, optIn: false, overridden: false, description: 'Orchestration patterns.', path: '/x/.builtin/skills/orchestration-patterns/SKILL.md' },
        { name: 'kubernetes', origin: 'builtin', enabled: false, optIn: true, overridden: false, description: 'Explore a cluster.', path: '/x/.builtin/skills/kubernetes/SKILL.md' },
      ],
      mcp: [],
      agents: [],
    };
    const text = capabilityDetail(snapshot, 'skills');
    expect(text).toContain('orchestration-patterns: on');
    expect(text).toContain('[file: /x/.builtin/skills/orchestration-patterns/SKILL.md]');
    expect(text).toContain('kubernetes: OFF (ships off)');
    expect(text).toContain('[file: /x/.builtin/skills/kubernetes/SKILL.md]');
  });
});
