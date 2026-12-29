import { describe, expect, it } from 'vitest';
import { ARTIFACT_TOOLS } from '../src/artifact-tools.js';
import type { BrowserHost } from '../src/ui/browser.js';
import { createUiTools } from '../src/pi/ui-tools.js';
import { ARTIFACT_GUIDANCE, UI_GUIDANCE } from '../src/prompts.js';

const publish = () => ARTIFACT_TOOLS.find((tool) => tool.name === 'publish_artifact')!.description;
const screenshot = () => createUiTools({ browser: {} as BrowserHost, sessionId: 's', scopeId: 'w', cwd: '.', scopeLabel: 'x' })
  .find((tool) => tool.name === 'ui_screenshot')!.description;

describe('routine screenshots stay in the chat, not in artifacts', () => {
  it('tells the agent not to publish before/after or verification screenshots unless asked', () => {
    expect(ARTIFACT_GUIDANCE).toMatch(/before\/after and verification screenshots are not artifacts/);
    expect(ARTIFACT_GUIDANCE).toContain('directly in the chat (ui_screenshot)');
    expect(ARTIFACT_GUIDANCE).toContain('only when the user explicitly asks');
    expect(ARTIFACT_GUIDANCE).toContain('standalone deliverables');
    expect(UI_GUIDANCE).toContain('already shows in the chat');
    expect(UI_GUIDANCE).toContain('do not also publish routine before/after or verification screenshots with publish_artifact unless the user explicitly asks');
  });

  it('says so on both tools', () => {
    expect(publish()).toContain('not for routine UI before/after or verification screenshots');
    expect(publish()).toContain('show those in the chat with ui_screenshot');
    expect(publish()).toContain('only when the user explicitly asks');
    expect(screenshot()).toContain('already shows the screenshot directly in the chat output');
    expect(screenshot()).toContain('publish_artifact unless the user explicitly asks');
  });
});
