import { mount, unmount } from 'svelte';
import FileFind from './components/FileFind.svelte';

export interface FileFindOptions {
  /** A changed file resets the search, even when the viewer itself stays mounted. */
  key?: string;
  /** Limit search to the document, not the viewer's toolbar or file tree. */
  content?: string;
  onopen?: () => void;
}

/** Adds the shared find bar to an existing file surface without wrapping or replacing its editor. */
export function fileFind(root: HTMLElement, options: FileFindOptions = {}) {
  const previous = root.getAttribute('data-file-find');
  root.setAttribute('data-file-find', '');
  const props = $state({ root, ...options });
  const instance = mount(FileFind, { target: root, props });
  return {
    update(next: FileFindOptions = {}) {
      props.key = next.key;
      props.content = next.content;
      props.onopen = next.onopen;
    },
    destroy() {
      void unmount(instance);
      if (previous === null) root.removeAttribute('data-file-find');
      else root.setAttribute('data-file-find', previous);
    },
  };
}
