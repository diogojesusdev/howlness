import type { AppRelease, AppState } from '@howlness/protocol';

/**
 * The version the app shows. A published payload knows its own version from the engine; a source checkout's is only
 * the placeholder version from its own package.json, so it shows the latest published release instead (and falls back
 * to its own when GitHub could not be read).
 */
export function shownVersion(
  app: Pick<AppState, 'version' | 'devBuild'> | null,
  latest: AppRelease | null,
  latestFailed = false,
): string {
  if (!app) return '';
  if (!app.devBuild) return app.version;
  return latest?.version ?? (latestFailed ? app.version : '');
}
