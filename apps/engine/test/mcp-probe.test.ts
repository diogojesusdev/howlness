import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { tempDir } from './helpers/tmp.js';
import { saveMcpServer } from '../src/mcp.js';
import { probeMcpServer } from '../src/pi/mcp.js';

let root = '';
let cwd = '';

const FAKE_SERVER = `
import readline from 'node:readline';
const send = (message) => process.stdout.write(JSON.stringify(message) + '\\n');
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  if (!line.trim()) return;
  let message;
  try { message = JSON.parse(line); } catch { return; }
  if (message.method === 'initialize') {
    send({ jsonrpc: '2.0', id: message.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'fake-mcp', version: '0.1.0' } } });
  } else if (message.method === 'tools/list') {
    send({ jsonrpc: '2.0', id: message.id, result: { tools: [{ name: 'ping', description: 'Reply with pong', inputSchema: { type: 'object', properties: {} } }] } });
  } else if (message.method === 'ping') {
    send({ jsonrpc: '2.0', id: message.id, result: {} });
  } else if (message.id !== undefined) {
    send({ jsonrpc: '2.0', id: message.id, result: {} });
  }
});
`;

beforeEach(() => {
  root = tempDir('mcp-probe-');
  cwd = path.join(root, 'repo');
  fs.mkdirSync(cwd, { recursive: true });
  process.env.HOWLNESS_DATA_DIR = path.join(root, 'data');
});

afterEach(() => {
  delete process.env.HOWLNESS_DATA_DIR;
  fs.rmSync(root, { recursive: true, force: true });
});

describe('MCP probe', () => {
  it('connects to a stdio server, lists its tools and disconnects', async () => {
    const serverFile = path.join(root, 'fake-mcp.mjs');
    fs.writeFileSync(serverFile, FAKE_SERVER);
    saveMcpServer({
      cwd,
      target: 'user',
      name: 'fake',
      config: { type: 'local', command: process.execPath, args: [serverFile], tools: ['*'] },
    });
    const result = await probeMcpServer(cwd, 'fake');
    expect(result.ok).toBe(true);
    expect(result.tools.map((tool) => tool.name)).toEqual(['ping']);
    expect(result.server).toEqual({ name: 'fake-mcp', version: '0.1.0' });
  }, 30_000);

  it('reports a command that does not exist instead of throwing', async () => {
    saveMcpServer({
      cwd,
      target: 'user',
      name: 'missing',
      config: { type: 'local', command: path.join(root, 'no-such-command'), tools: ['*'] },
    });
    const result = await probeMcpServer(cwd, 'missing');
    expect(result.ok).toBe(false);
    expect(result.error).toBeTruthy();
  }, 30_000);
});
