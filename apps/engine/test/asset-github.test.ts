import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchGithubAgent, fetchGithubSkill, parseGithubLink } from '../src/asset-github.js';

const skillFile = `---\nname: pdf-tools\ndescription: Reads PDFs.\n---\n\nUse pdfplumber.\n`;
const agentFile = `---\nname: Security Auditor\ndescription: Checks code for secrets.\n---\n\nReview it.\n`;

function textResponse(body: string, status = 200): Response {
  return new Response(body, { status, headers: { 'content-type': 'text/plain' } });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('GitHub asset links', () => {
  it('parses blob, raw and tree links', () => {
    expect(parseGithubLink('https://github.com/o/r/blob/main/.github/skills/x/SKILL.md')).toMatchObject({
      owner: 'o', repo: 'r', ref: 'main', segments: ['.github', 'skills', 'x', 'SKILL.md'], mode: 'file',
    });
    expect(parseGithubLink('https://raw.githubusercontent.com/o/r/main/SKILL.md')).toMatchObject({
      owner: 'o', repo: 'r', ref: 'main', segments: ['SKILL.md'], mode: 'file',
    });
    expect(parseGithubLink('https://github.com/o/r/tree/main/skills/x')).toMatchObject({ mode: 'dir' });
  });

  it('rejects every host that is not GitHub', () => {
    expect(() => parseGithubLink('https://gitlab.com/o/r/-/blob/main/SKILL.md')).toThrow(/github\.com/i);
    expect(() => parseGithubLink('http://github.com/o/r/blob/main/SKILL.md')).toThrow(/https/i);
    expect(() => parseGithubLink('https://evil.example/github.com/o/r/SKILL.md')).toThrow(/github\.com/i);
  });

  it('fetches a skill file from the raw host and keeps its name', async () => {
    const fetchMock = vi.fn(async (url: string | URL) => {
      expect(String(url)).toBe('https://raw.githubusercontent.com/o/r/main/.github/skills/pdf-tools/SKILL.md');
      return textResponse(skillFile);
    });
    vi.stubGlobal('fetch', fetchMock);
    const asset = await fetchGithubSkill('https://github.com/o/r/blob/main/.github/skills/pdf-tools/SKILL.md');
    expect(asset.name).toBe('pdf-tools');
    expect(asset.description).toBe('Reads PDFs.');
    expect(asset.files).toEqual([{ path: 'SKILL.md', content: skillFile }]);
  });

  it('fetches an agent file and derives its name', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => textResponse(agentFile)));
    const asset = await fetchGithubAgent('https://github.com/o/r/blob/main/agents/security.agent.md');
    expect(asset.name).toBe('Security Auditor');
    expect(asset.files[0]!.path).toBe('security.agent.md');
  });

  it('rejects a redirect away from GitHub', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 302, headers: { location: 'https://evil.example/SKILL.md' } })));
    await expect(fetchGithubSkill('https://github.com/o/r/blob/main/SKILL.md')).rejects.toThrow(/github\.com/i);
  });

  it('rejects a binary file', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(Buffer.from([0, 1, 2, 3]), { status: 200 })));
    await expect(fetchGithubSkill('https://github.com/o/r/blob/main/SKILL.md')).rejects.toThrow(/binary/i);
  });

  it('rejects a folder link for an agent', async () => {
    await expect(fetchGithubAgent('https://github.com/o/r/tree/main/agents')).rejects.toThrow(/file/i);
  });

  it('downloads every text file of a skill folder', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL) => {
      const value = String(url);
      if (value.startsWith('https://api.github.com/repos/o/r/contents/skills/demo')) {
        return new Response(JSON.stringify([
          { type: 'file', name: 'SKILL.md', path: 'skills/demo/SKILL.md', size: 60, download_url: 'https://raw.githubusercontent.com/o/r/main/skills/demo/SKILL.md' },
          { type: 'file', name: 'helper.md', path: 'skills/demo/references/helper.md', size: 10, download_url: 'https://raw.githubusercontent.com/o/r/main/skills/demo/references/helper.md' },
        ]), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (value.endsWith('/SKILL.md')) return textResponse(skillFile);
      return textResponse('helper');
    }));
    const asset = await fetchGithubSkill('https://github.com/o/r/tree/main/skills/demo');
    expect(asset.name).toBe('pdf-tools');
    expect(asset.files.map((file) => file.path).sort()).toEqual(['SKILL.md', 'references/helper.md']);
  });

  it('refuses a skill folder without a SKILL.md', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify([
      { type: 'file', name: 'readme.md', path: 'skills/demo/readme.md', size: 10, download_url: 'https://raw.githubusercontent.com/o/r/main/skills/demo/readme.md' },
    ]), { status: 200, headers: { 'content-type': 'application/json' } })));
    await expect(fetchGithubSkill('https://github.com/o/r/tree/main/skills/demo')).rejects.toThrow(/SKILL\.md/i);
  });
});
