import type { PromptRef, RefGroupId, RefKind } from '@howlness/protocol';
import type { IconName } from './icons';

/** One icon per kind of reference, from the shared vocabulary, so a chip says what domain it is in at a glance. */
export const REF_ICONS: Record<RefKind, IconName> = {
  file: 'file',
  folder: 'folder',
  artifact: 'artifact',
  session: 'message-square',
  workspace: 'folder-open',
  att: 'paperclip',
  branch: 'git-branch',
  commit: 'git-commit',
  diff: 'git-pull-request',
  change: 'blocks',
  spec: 'file-text',
  step: 'list-checks',
  agent: 'bot',
  skill: 'sparkles',
  model: 'cpu',
  quote: 'quote',
  hook: 'zap',
  hookvar: 'code',
  secret: 'key-round',
};

export const GROUP_ICONS: Record<RefGroupId, IconName> = {
  openspec: 'blocks',
  scm: 'git-branch',
  files: 'files',
  artifacts: 'artifact',
  sessions: 'message-square',
  workspaces: 'folder-open',
  secrets: 'key-round',
  attachments: 'paperclip',
  agents: 'bot',
  skills: 'sparkles',
  models: 'cpu',
  hooks: 'zap',
};

/** An attachment chip shows a picture icon for pictures. */
export function iconOf(ref: PromptRef, attachmentKind?: 'image' | 'text' | 'document'): IconName {
  return ref.kind === 'att' && attachmentKind === 'image' ? 'image' : REF_ICONS[ref.kind];
}
