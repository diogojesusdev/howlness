/**
 * The pictures inside a tool result, whatever shape the tool returned them in:
 * PI and MCP image blocks (`{ type: 'image', data, mimeType }`), ACP content
 * wrappers (`{ type: 'content', content: { … } }`), MCP embedded resources with
 * an image blob, and objects that carry such a list under `content` (Copilot's
 * `rawOutput`). Text and links are never fetched: only bytes already in the
 * result become images.
 */
export interface ToolImageBlock {
  data: string;
  mimeType: string;
}

export const MAX_TOOL_IMAGES = 6;
const MAX_DEPTH = 4;

export function imageBlocks(content: unknown, limit = MAX_TOOL_IMAGES): ToolImageBlock[] {
  const found: ToolImageBlock[] = [];
  const visit = (value: unknown, depth: number) => {
    if (found.length >= limit || depth > MAX_DEPTH || !value || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      for (const entry of value) visit(entry, depth + 1);
      return;
    }
    const block = value as { type?: unknown; data?: unknown; mimeType?: unknown; content?: unknown; resource?: unknown };
    if (block.type === 'image' && typeof block.data === 'string' && block.data) {
      found.push({ data: block.data, mimeType: imageMime(block.mimeType) });
      return;
    }
    if (block.type === 'resource' && block.resource && typeof block.resource === 'object') {
      const resource = block.resource as { blob?: unknown; mimeType?: unknown };
      if (typeof resource.blob === 'string' && resource.blob && typeof resource.mimeType === 'string' && resource.mimeType.startsWith('image/')) {
        found.push({ data: resource.blob, mimeType: resource.mimeType });
      }
      return;
    }
    if (block.content !== undefined) visit(block.content, depth + 1);
  };
  visit(content, 0);
  return found;
}

function imageMime(value: unknown): string {
  return typeof value === 'string' && value.startsWith('image/') ? value : 'image/png';
}

export function imageExtension(mime: string): string {
  if (mime === 'image/jpeg') return '.jpg';
  if (mime === 'image/webp') return '.webp';
  if (mime === 'image/gif') return '.gif';
  return '.png';
}
