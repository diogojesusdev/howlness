<script lang="ts">
import { Editor } from '@tiptap/core';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table';
import { Markdown } from '@tiptap/markdown';
import StarterKit from '@tiptap/starter-kit';
import { untrack } from 'svelte';
import { fileFind } from '../fileFind.svelte';

/**
 * A Markdown file as one rich-text surface: the rendered document is what the
 * user types into (TipTap, Markdown in and out, as My Notes). It is built from
 * `text` once per `version` and never from what the user typed, so a reload of
 * the file underneath or a parent re-render cannot reset the text under the
 * caret: the owner bumps `version` to load new text on purpose.
 */
let {
  text,
  version = 0,
  editable = true,
  label = 'Document',
  onChange,
  onReady,
  onSave,
}: {
  text: string;
  version?: number;
  editable?: boolean;
  label?: string;
  /** The document as Markdown after each edit. */
  onChange?: (markdown: string) => void;
  /** The seed as this editor writes it back (its own Markdown style), to compare edits against. */
  onReady?: (markdown: string) => void;
  /** Ctrl/Cmd+S inside the surface. */
  onSave?: () => void;
} = $props();

let host = $state<HTMLDivElement | undefined>();
let editor = $state.raw<Editor | null>(null);

$effect(() => {
  void version;
  const element = host;
  if (!element) return;
  const instance = untrack(() => new Editor({
    element,
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3, 4, 5, 6] },
        // Its trailing empty paragraph is added by any transaction, a mere click included, which reads as an edit.
        trailingNode: false,
        link: { openOnClick: false, autolink: true },
      }),
      Markdown.configure({ indentation: { style: 'space', size: 2 } }),
      TaskList,
      TaskItem.configure({ nested: true }),
      Table.configure({ resizable: false }),
      TableRow,
      TableHeader,
      TableCell,
    ],
    content: text,
    contentType: 'markdown',
    editable,
    editorProps: {
      attributes: {
        class: 'hl-prose os-md-prose',
        role: 'textbox',
        'aria-label': label,
        'aria-multiline': 'true',
        spellcheck: 'true',
      },
      handleKeyDown: (_view, event) => {
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
          event.preventDefault();
          onSave?.();
          return true;
        }
        return false;
      },
    },
    onUpdate: ({ editor: current }) => onChange?.(current.getMarkdown()),
  }));
  editor = instance;
  untrack(() => onReady?.(instance.getMarkdown()));
  return () => {
    instance.destroy();
    if (editor === instance) editor = null;
  };
});

$effect(() => {
  const on = editable;
  if (editor && editor.isEditable !== on) editor.setEditable(on, false);
});
</script>

<div class="os-md-surface" class:readonly={!editable} bind:this={host} use:fileFind={{ key: `${label}:${version}` }}></div>

<style>
  .os-md-surface { border: 1px solid var(--border); background: var(--surface-sunken); cursor: text; min-height: 200px; }
  .os-md-surface:focus-within { border-color: var(--border-strong); }
  .os-md-surface.readonly { cursor: default; }

  /* The editor content is created by ProseMirror, so these rules are global. */
  :global(.os-md-prose) { min-height: 200px; padding: 12px 16px; outline: none; }
  :global(.os-md-prose:focus) { outline: none; }
  :global(.os-md-prose ul[data-type='taskList']) { list-style: none; padding-left: 2px; }
  :global(.os-md-prose ul[data-type='taskList'] > li) { display: flex; align-items: flex-start; gap: 8px; }
  :global(.os-md-prose ul[data-type='taskList'] > li > label) { flex: 0 0 auto; margin-top: 3px; user-select: none; }
  :global(.os-md-prose ul[data-type='taskList'] > li > div) { flex: 1 1 auto; min-width: 0; }
  :global(.os-md-prose ul[data-type='taskList'] p) { margin: 0; }
  :global(.os-md-prose ul[data-type='taskList'] input[type='checkbox']) { accent-color: var(--primary); }
  :global(.os-md-prose .tableWrapper) { overflow-x: auto; }
  :global(.os-md-prose a) { color: var(--info); text-decoration: underline; }
</style>
