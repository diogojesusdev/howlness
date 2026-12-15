/** File type of a path: the kind that tints its tree icon, and the highlight.js language of the editor. */
export type FileKind = 'java' | 'json' | 'yaml' | 'script' | 'web' | 'markdown' | 'shell' | 'xml' | 'config' | 'sql' | 'other';

export const FILE_KIND_COLORS: Record<FileKind, string> = {
  java: '#e58a4b', json: '#e5c07b', yaml: '#d5688a', script: '#5aa9e6',
  web: '#c678dd', markdown: '#7fb7a4', shell: '#98c379', xml: '#d9a35b',
  config: '#9aa5b1', sql: '#56b6c2', other: 'var(--text)',
};

const BY_EXT: Record<string, FileKind> = {
  java: 'java', kt: 'java', groovy: 'java', gradle: 'java',
  json: 'json', jsonc: 'json',
  yaml: 'yaml', yml: 'yaml',
  ts: 'script', tsx: 'script', js: 'script', jsx: 'script', mjs: 'script', cjs: 'script', svelte: 'script',
  html: 'web', htm: 'web', css: 'web', scss: 'web',
  md: 'markdown', markdown: 'markdown',
  sh: 'shell', bash: 'shell', zsh: 'shell', ps1: 'shell', bat: 'shell', cmd: 'shell',
  xml: 'xml', xsd: 'xml', xsl: 'xml', pom: 'xml',
  properties: 'config', toml: 'config', ini: 'config', env: 'config',
  sql: 'sql',
};

const LANG: Record<string, string> = {
  java: 'java', kt: 'kotlin', groovy: 'groovy', gradle: 'groovy', json: 'json', jsonc: 'json', yaml: 'yaml', yml: 'yaml',
  ts: 'typescript', tsx: 'typescript', js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript',
  svelte: 'xml', html: 'xml', htm: 'xml', xml: 'xml', xsd: 'xml', xsl: 'xml', css: 'css', scss: 'scss',
  sh: 'bash', bash: 'bash', zsh: 'bash', ps1: 'powershell', bat: 'dos', cmd: 'dos',
  properties: 'properties', toml: 'ini', ini: 'ini', sql: 'sql', py: 'python', go: 'go', rs: 'rust', md: 'markdown',
};

const extOf = (path: string): string => {
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase();
  if (name === 'pom.xml') return 'xml';
  if (name === 'dockerfile') return 'dockerfile';
  const dot = name.lastIndexOf('.');
  return dot < 0 ? '' : name.slice(dot + 1);
};

export const fileKind = (path: string): FileKind => BY_EXT[extOf(path)] ?? 'other';

/** highlight.js language of a path, or null when it has none (shown as plain text). */
export const fileLanguage = (path: string): string | null => {
  const ext = extOf(path);
  return ext === 'dockerfile' ? 'dockerfile' : LANG[ext] ?? null;
};
