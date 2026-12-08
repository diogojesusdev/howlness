import type { OpenSpecInfo, OpenSpecSessionTag } from '@howlness/protocol';

/**
 * What a session in an OpenSpec root is told in its system prompt. A session
 * tagged with a change gets the change's rules; any other session in the
 * folder gets one line saying it is an OpenSpec root. Filled into the core
 * through `SessionHost.addPromptContributor` (see index.ts).
 */

export function openspecGuidance(info: OpenSpecInfo, tag: OpenSpecSessionTag): string {
  const folder = `openspec/changes/${tag.change}/`;
  return [
    `This session works on the OpenSpec change "${tag.change}"${tag.stage ? ` (stage: ${tag.stage})` : ''}`
      + ` in ${info.storeId ? `the planning store "${info.storeId}"` : 'this folder'}, rooted at ${info.root}.`,
    `The change lives in ${folder}; the main specs in openspec/specs/. The workflow schema is ${info.schema ?? 'the default one (spec-driven)'}: write its artifacts in the order the schema declares.`,
    `Do not rename or move ${folder}: only the Archive stage moves it to openspec/changes/archive/.`,
    'When review.md exists, keep its `VERDICT:` and `CHANGES_APPLIED:` lines true: the app reads them to decide when Apply can start.',
    'Tick a task in tasks.md (`- [x]`) only when it is done and verified; the app shows the checklist to the user.',
    'The openspec CLI (`openspec status`, `openspec validate <change>`) and the store\'s openspec-* skills are the reference for the file formats.',
  ].join('\n');
}

export function openspecStoreNote(info: OpenSpecInfo): string {
  return `This folder is an OpenSpec root${info.storeId ? ` (planning store "${info.storeId}")` : ''}: changes live in openspec/changes/<id>/ and specs in openspec/specs/. `
    + 'Use its openspec-* skills when you work on them.';
}
