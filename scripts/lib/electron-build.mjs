import path from 'node:path';

/**
 * esbuild settings for the desktop shell (apps/desktop/electron): one CommonJS file
 * per entry in apps/desktop/dist-electron. Electron's main and (sandboxed) preload
 * processes load CommonJS, and `electron` itself is provided at runtime.
 * Shared by the dev launcher and the packaging script; the engine's harness build
 * probe (apps/engine/src/harness.ts) uses the same settings to vet a shell change.
 */
export function shellBuildOptions(root, { sourcemap = false } = {}) {
  const desktop = path.join(root, 'apps', 'desktop');
  return {
    entryPoints: {
      main: path.join(desktop, 'electron', 'main.ts'),
      preload: path.join(desktop, 'electron', 'preload.ts'),
    },
    outdir: path.join(desktop, 'dist-electron'),
    outExtension: { '.js': '.cjs' },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node24',
    external: ['electron'],
    sourcemap,
    logLevel: 'info',
  };
}
