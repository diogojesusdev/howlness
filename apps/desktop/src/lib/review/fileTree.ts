/**
 * The changed files of a pull request as a folder tree (ADR-0059). Folders that hold only one folder are one row
 * (`src/lib/review`), and every folder and file sits in reading order: by the earliest layer and rank below it, so the
 * tree read top to bottom is the order the engine suggests. Without an order, folders come first, then path order.
 */
import type { DiffFile } from '@howlness/protocol';

export interface FolderNode {
  kind: 'folder';
  /** The folder's full path: what its fold state is kept under. */
  key: string;
  /** What the row shows: the folder's name, or the chain of single folders it stands for. */
  label: string;
  /** Every file below it, in reading order. */
  files: DiffFile[];
  children: TreeNode[];
}
export interface FileNode { kind: 'file'; key: string; file: DiffFile }
export type TreeNode = FolderNode | FileNode;

const dirOf = (file: string) => file.slice(0, Math.max(0, file.lastIndexOf('/')));
const rankOf = (file: DiffFile) => file.order?.rank ?? Infinity;
const layerOf = (node: TreeNode) => (node.kind === 'file' ? node.file.order?.layer : earliestLayer(node.files)) ?? Infinity;
const compare = <T>(one: T, two: T) => (one === two ? 0 : one < two ? -1 : 1);

function firstOf(node: TreeNode): DiffFile {
  return node.kind === 'file' ? node.file : node.files[0]!;
}

/**
 * The rows of a folder in reading order: by the earliest layer below each, then folders before files (so a folder's own
 * files stay together in the diff, under one folder band), then by the earliest rank, then by path in git's byte order.
 * Without a reading order the tree reads like GitHub's own file tree.
 */
function before(a: TreeNode, b: TreeNode): number {
  const one = firstOf(a);
  const two = firstOf(b);
  return compare(layerOf(a), layerOf(b))
    || compare(a.kind === 'folder' ? 0 : 1, b.kind === 'folder' ? 0 : 1)
    || compare(rankOf(one), rankOf(two))
    || compare(one.path, two.path);
}

/** Sorts each folder's rows and fills its `files` in that order; merges a folder that holds one folder and no file. */
function settle(folder: FolderNode): void {
  for (const child of folder.children) if (child.kind === 'folder') settle(child);
  folder.children = folder.children.map((child) => {
    let node = child;
    while (node.kind === 'folder' && node.children.length === 1 && node.children[0]!.kind === 'folder') {
      const only: FolderNode = node.children[0];
      node = { ...only, label: `${node.label}/${only.label}` };
    }
    return node;
  });
  folder.children.sort(before);
  folder.files = folder.children.flatMap((child) => (child.kind === 'file' ? [child.file] : child.files));
}

/** The top rows of the tree: the folders and files at the root of the repository. */
export function fileTree(files: readonly DiffFile[]): TreeNode[] {
  const root: FolderNode = { kind: 'folder', key: '', label: '', files: [], children: [] };
  const folders = new Map<string, FolderNode>([['', root]]);
  const folderAt = (dir: string): FolderNode => {
    const known = folders.get(dir);
    if (known) return known;
    const node: FolderNode = { kind: 'folder', key: dir, label: dir.slice(dir.lastIndexOf('/') + 1), files: [], children: [] };
    folders.set(dir, node);
    folderAt(dirOf(dir)).children.push(node);
    return node;
  };
  for (const file of files) folderAt(dirOf(file.path)).children.push({ kind: 'file', key: file.path, file });
  settle(root);
  return root.children;
}

/** The files as the tree lists them: the order of the diff, so the list and the diff read the same way. */
export function treeOrder(files: readonly DiffFile[]): DiffFile[] {
  return fileTree(files).flatMap((node) => (node.kind === 'file' ? [node.file] : node.files));
}

/** The rows on screen, with their depth: what is inside a folded folder is left out. */
export function visibleRows(nodes: readonly TreeNode[], folded: (folder: FolderNode) => boolean, depth = 0): Array<{ node: TreeNode; depth: number }> {
  return nodes.flatMap((node) => [
    { node, depth },
    ...(node.kind === 'folder' && !folded(node) ? visibleRows(node.children, folded, depth + 1) : []),
  ]);
}

/** The first reading layer below a folder (or of a file), when there is one. */
export function earliestLayer(files: readonly DiffFile[]): number | null {
  const layers = files.map((file) => file.order?.layer).filter((layer): layer is number => typeof layer === 'number');
  return layers.length ? Math.min(...layers) : null;
}

/**
 * A file's name split so a narrow list cuts the stem and keeps the end that tells files apart: `.html`, `.ts`, or a
 * short qualifier with it (`.spec.ts`, `.d.ts`).
 */
export function nameParts(path: string): { stem: string; tail: string } {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const parts = name.split('.');
  if (parts.length < 2 || !parts[0]) return { stem: name, tail: '' };
  const keep = parts.length >= 3 && parts.at(-2)!.length <= 4 ? 2 : 1;
  const tail = `.${parts.slice(-keep).join('.')}`;
  return { stem: name.slice(0, name.length - tail.length), tail };
}

/** What hovering a file says: its path, why it sits where it does, and what it uses and is used by. */
export function orderTip(file: DiffFile): string {
  const order = file.order;
  if (!order) return file.path;
  const base = (path: string) => path.slice(path.lastIndexOf('/') + 1);
  const list = (paths: string[]) => (paths.length > 4 ? `${paths.slice(0, 4).map(base).join(', ')} and ${paths.length - 4} more` : paths.map(base).join(', '));
  return [
    file.path,
    `${order.layer === null ? 'No reading layer' : `Layer ${order.layer}`}: ${order.why}`,
    order.uses.length ? `Uses ${list(order.uses)}` : '',
    order.usedBy.length ? `Used by ${list(order.usedBy)}` : '',
  ].filter(Boolean).join('\n');
}
