import { runNpm } from './npm.mjs';

/**
 * Asks the registry which version a channel (dist-tag) points at, through `npm view` so the user's npm configuration
 * (proxy, mirror, credentials) applies. Offline is normal: it fails fast (no retries, 5 s) and the answer is null.
 */
export async function latestVersion(ctx, channel) {
  const result = await runNpm(ctx, ['view', `${ctx.layout.packageName}@${channel}`, '--json', '--fetch-retries=0', '--fetch-timeout=5000', '--loglevel=error'], { timeoutMs: 30_000 });
  if (result.code !== 0) return null;
  try {
    let manifest = JSON.parse(result.stdout);
    if (Array.isArray(manifest)) manifest = manifest[manifest.length - 1];
    if (!manifest || typeof manifest.version !== 'string') return null;
    return {
      version: manifest.version,
      electron: manifest.howlness?.electron ?? null,
      minLauncher: manifest.howlness?.minLauncher ?? null,
    };
  } catch {
    return null;
  }
}
