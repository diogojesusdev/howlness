/**
 * The artifact tools both agent loops get: PI sessions as custom tools (`pi/tools.ts`), Copilot CLI sessions over
 * the engine's MCP endpoint (`mcp-artifacts.ts`). One wording, so both backends behave the same.
 */

/** What a session can do with its repo's artifact collection; every answer is the text the agent sees. */
export interface ArtifactToolHost {
  publish(input: { id?: string; title?: string; summary?: string; content?: string; filename?: string; path?: string; etag?: string; open?: boolean }): { text: string };
  list(): string;
  read(input: { id: string; offset: number; maxChars: number }): string;
}

export const READ_ARTIFACT_DEFAULT = 20_000;
export const READ_ARTIFACT_MAX = 100_000;

interface ArtifactToolSpec {
  name: string;
  label: string;
  description: string;
  promptSnippet: string;
  properties: Record<string, { type: string; description: string }>;
  required: string[];
  run(host: ArtifactToolHost, params: Record<string, unknown>): string;
}

const str = (value: unknown): string | undefined => (typeof value === 'string' && value.length ? value : undefined);

export const ARTIFACT_TOOLS: ArtifactToolSpec[] = [
  {
    name: 'publish_artifact',
    label: 'Publish an artifact',
    description:
      'Put something you made in the Workspace artifacts tab and right-side panel of this repo/folder, where the user can open, quote, edit and delete it: '
      + 'an interactive HTML canvas (filename ending in .html, opened in the right-side bar with the pre-injected window.howlness SDK for '
      + 'two-way session & workspace interaction: howlness.sendPrompt(text, { mode }), howlness.sendState(data, prompt), howlness.getSession(), '
      + 'howlness.getHistory(), howlness.listSessions(), howlness.startSession({ prompt, title }), howlness.openSession(id), howlness.on(type, fn), '
      + 'howlness.ws(), and <button data-howl-prompt="...">), a visual concept or mockup (PNG, SVG), a design, a report, a plan, a spec. '
      + 'Artifacts are kept by howlness outside the repo and shared by every session of it, so never '
      + 'write such deliverables into the repo. Give a short title and either the text (content; the file name sets the kind: '
      + 'reports as .html; .md for plans, specs and short notes, and it is what you get with no file name; .svg, .txt) or the path of a file you wrote (copied in; an image or a page you rendered, '
      + 'relative to the working folder or absolute). Publishing again with the same id updates it; passing id + open: true with no content/path '
      + 'opens that existing artifact in the right-side panel. If the user or another '
      + 'session changed it since you last wrote it, pass the etag you read with read_artifacts, after taking their change into '
      + 'account. Link it in your reply as [title](howlness:artifact/<id>). Not for code changes, short answers or logs, and not for routine UI '
      + 'before/after or verification screenshots: show those in the chat with ui_screenshot, and publish a screenshot only when the '
      + 'user explicitly asks; artifacts are for standalone deliverables (HTML canvases, mockups, visual concepts, reports, plans, specs). '
      + 'It is the user\'s surface, not a mailbox: publish only what they will read, open or interact with — never a note to '
      + 'yourself or to another session (a handover goes in the prompt or message_session you send, and lasting knowledge in '
      + 'the repo). The list is finite and only the user can clear it.',
    promptSnippet: 'publish_artifact: put an interactive HTML canvas (with window.howlness bridge), mockup, image, report or plan in the right-side panel / Workspace artifacts tab (not in the repo).',
    properties: {
      title: { type: 'string', description: 'Short title shown in the tab, e.g. "Icon concepts".' },
      summary: { type: 'string', description: 'One line on what it is (optional).' },
      content: { type: 'string', description: 'The full text (markdown, HTML, SVG...). Give this or path, not both.' },
      filename: { type: 'string', description: 'The file name to keep it under, e.g. "prototype.html" (optional; sets the kind).' },
      path: { type: 'string', description: 'Instead of content: a file you wrote to copy in (an image, a page).' },
      id: { type: 'string', description: 'The id a previous publish returned, to update or open that artifact.' },
      etag: { type: 'string', description: 'When updating something the user or another session changed: the etag you read.' },
      open: { type: 'boolean', description: 'Focus it in the user\'s side panel: opened right away when they are looking at this session, otherwise when they come back to it (default true for .html canvases; also works with just id + open: true).' },
    },
    required: [],
    run: (host, params) => host.publish({
      id: str(params.id),
      title: str(params.title),
      summary: typeof params.summary === 'string' ? params.summary : undefined,
      content: typeof params.content === 'string' ? params.content : undefined,
      filename: str(params.filename),
      path: str(params.path),
      etag: str(params.etag),
      open: typeof params.open === 'boolean' ? params.open : undefined,
    }).text,
  },
  {
    name: 'read_artifacts',
    label: 'Read artifacts',
    description:
      'Read the Workspace artifacts tab of this repo/folder: without id the list (who made each, who changed it last, the user included), '
      + `with an id the text of that artifact and its etag (${READ_ARTIFACT_DEFAULT} characters by default, at most `
      + `${READ_ARTIFACT_MAX}; offset reads further). Read an artifact before changing it: the user may have edited it. `
      + 'The list is the user\'s surface, not a mailbox: it is no place for a note to yourself or to another session.',
    promptSnippet: 'read_artifacts: list or read this repo\'s artifacts (and see whether the user edited one).',
    properties: {
      id: { type: 'string', description: 'The artifact to read; omit for the list.' },
      offset: { type: 'number', description: 'Start at this character (to read on where the last read stopped).' },
      max_chars: { type: 'number', description: `How many characters (default ${READ_ARTIFACT_DEFAULT}, at most ${READ_ARTIFACT_MAX}).` },
    },
    required: [],
    run: (host, params) => {
      const id = str(typeof params.id === 'string' ? params.id.trim().replace(/^howlness:artifact\//, '') : undefined);
      if (!id) return host.list();
      const offset = Number.isFinite(params.offset) ? Math.max(0, Math.floor(params.offset as number)) : 0;
      const maxChars = Number.isFinite(params.max_chars)
        ? Math.max(1, Math.min(READ_ARTIFACT_MAX, Math.floor(params.max_chars as number)))
        : READ_ARTIFACT_DEFAULT;
      return host.read({ id, offset, maxChars });
    },
  },
];

/** Runs one artifact tool; a failure is a sentence for the agent, not an exception. */
export function runArtifactTool(name: string, host: ArtifactToolHost, params: Record<string, unknown>): string {
  const tool = ARTIFACT_TOOLS.find((item) => item.name === name);
  if (!tool) return `There is no tool ${name}.`;
  try {
    return tool.run(host, params ?? {});
  } catch (error) {
    return `That did not work: ${error instanceof Error ? error.message : String(error)}`;
  }
}
