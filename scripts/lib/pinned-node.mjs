import path from 'node:path';

/**
 * The Node the repository pins under `.tools/node` (not in git): the Windows zip keeps `node.exe` at the top, the
 * macOS and Linux tarballs keep it in `bin/`.
 */
export function pinnedNodePath(root, platform = process.platform) {
  return platform === 'win32' ? path.join(root, '.tools', 'node', 'node.exe') : path.join(root, '.tools', 'node', 'bin', 'node');
}

/** How to install a Node.js new enough for howlness, in the words of this platform. */
export function installNodeHint(platform = process.platform) {
  if (platform === 'win32') return 'winget install OpenJS.NodeJS.LTS';
  if (platform === 'darwin') return 'brew install node';
  return 'your package manager, or https://nodejs.org';
}
