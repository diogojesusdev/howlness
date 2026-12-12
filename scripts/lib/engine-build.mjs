import path from 'node:path';

/**
 * esbuild settings for the engine as one ESM file, shared by the installer build
 * (scripts/package-engine.mjs) and the dev launcher (scripts/dev-electron.mjs).
 * Dependencies stay external: they are resolved from node_modules next to the bundle.
 */
export const ENGINE_EXTERNALS = ['@earendil-works/*', 'ws', 'mammoth', 'xlsx', 'jszip', 'pdfjs-dist', 'playwright-core', 'yaml', 'esbuild', 'node-pty'];

export function engineBuildOptions(root, outfile) {
  return {
    entryPoints: [path.join(root, 'apps', 'engine', 'src', 'main.ts')],
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'esm',
    outfile,
    external: ENGINE_EXTERNALS,
    logLevel: 'warning',
  };
}
