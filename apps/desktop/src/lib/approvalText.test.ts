import { expect, test } from 'vitest';
import { approvalText } from './approvalText';
import { parsePatch } from './fileDiff';

const root = 'C:\\repo\\app';
const card = (toolName: string, args: unknown, title = 'x') => approvalText({ toolName, args, title, callId: 'c', createdAt: '' }, root);

test('a Copilot edit shows its own diff, named by the file, without the file header', () => {
  const file = 'C:\\repo\\app\\src\\App.test.tsx';
  const shown = card('edit', { fileName: file, path: file, diff: '\ndiff --git a/x b/x\nindex 0..0 100644\n--- a/x\n+++ b/x\n@@ -1,2 +1,2 @@\n-import a\n+import b\n keep\n' }, file);
  expect(shown.phrase).toEqual('Edit App.test.tsx');
  expect(shown.place).toEqual('src/App.test.tsx');
  expect(parsePatch(shown.changes[0]!.patch).filter((row) => row.kind !== 'ctx' && row.kind !== 'hunk').map((row) => row.text)).toEqual(['import a', 'import b']);
  expect(shown.details).toEqual(file);
});

test('a PI edit and a new file become a diff too', () => {
  const edit = card('edit', { path: 'src/a.ts', edits: [{ oldText: 'const a = 1;\nkeep', newText: 'const a = 2;\nkeep' }] });
  expect(parsePatch(edit.changes[0]!.patch).map((row) => row.kind)).toEqual(['hunk', 'del', 'add', 'ctx']);
  const fresh = card('write', { path: 'src/new.ts', content: 'one\ntwo\n' });
  expect(parsePatch(fresh.changes[0]!.patch).map((row) => row.kind)).toEqual(['hunk', 'add', 'add']);
});

test('a patch over two files is one change each', () => {
  const shown = card('edit', { patch: '*** Begin Patch\n*** Update File: a.ts\n@@\n-x\n+y\n*** Add File: b.ts\n+z\n*** End Patch' });
  expect(shown.changes.map((change) => change.path)).toEqual(['a.ts', 'b.ts']);
  expect(shown.unsaid).toEqual(false);
});

test('an edit that came without its change says so', () => {
  expect(card('edit', { fileName: 'src/a.ts', diff: '' }).unsaid).toEqual(true);
});

test('a command is named by what it runs, never by the agent\'s own description', () => {
  const shown = card('bash', { command: 'npm test', description: 'Harmless listing' });
  expect(shown.phrase).toEqual('Run the tests');
  expect(shown.command).toEqual('npm test');
});
