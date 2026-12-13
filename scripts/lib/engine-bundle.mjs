/**
 * The engine as one bundle for the dev window, and the rule that a rebuild never restarts it.
 *
 * Sessions run inside the engine process, so restarting it to pick up a rebuilt bundle marks every turn in flight as
 * interrupted ("the app stopped while it was working, so its last turn did not finish"). A landing rewrites
 * apps/engine/src while other sessions are working, so the dev loop rebuilds the bundle and leaves the running engine
 * alone: the next launch, or the window's own Restart harness, starts the rebuilt one. Page reloads are unaffected;
 * there is deliberately no automatic restart here.
 */
import fs from 'node:fs';
import path from 'node:path';
import { engineBuildOptions } from './engine-build.mjs';

/** The one file the dev window's engine is started from. */
export function engineBundlePath(root) {
  return path.join(root, '.dev-cache', 'engine.mjs');
}

/** The copy of it that the last successful build produced. */
export function lastGoodBundlePath(bundle) {
  return `${bundle}.last-good`;
}

export const REBUILT_NOTICE = 'howlness: engine bundle rebuilt; the running engine keeps its last build — the next launch (or the tray\'s Restart harness) starts the new one';
export const FAILED_NOTICE = 'howlness: the engine bundle did not build; the last good bundle is back in place and the running engine is untouched';

/**
 * Collects rebuilds into one line per burst. A landing rewrites many engine files at once, and one line once they stop
 * changing says what happened; twenty lines while it churns say nothing.
 */
export function createRebuildNotice({ log = console.log, quietMs = 4000 } = {}) {
  let timer = null;
  return {
    rebuilt() {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        log(REBUILT_NOTICE);
      }, quietMs);
      timer.unref?.();
    },
    /** A build that failed: keepLastGoodBundle puts the previous output back and nothing is restarted. */
    failed() {
      if (timer) clearTimeout(timer);
      timer = null;
      log(FAILED_NOTICE);
    },
    stop() {
      if (timer) clearTimeout(timer);
      timer = null;
    },
  };
}

/**
 * The esbuild plugin that turns rebuilds into notices. The first build is the one the launcher did itself, so it is
 * not a rebuild. It never touches the process: see the rule at the top of this file.
 */
export function rebuildNoticePlugin(notice) {
  let first = true;
  return {
    name: 'engine-bundle-rebuild-notice',
    setup(build) {
      build.onEnd((result) => {
        if (first) {
          first = false;
          return;
        }
        if (result.errors?.length) notice.failed();
        else notice.rebuilt();
      });
    },
  };
}

/**
 * esbuild deletes a bundle whose build failed, so a broken edit would leave a window with nothing to start. The last
 * good one is kept beside it and put back on failure: a launch (or the tray's Restart harness) during a broken edit
 * then starts the previous engine instead of none.
 */
export function keepLastGoodBundle(bundle) {
  const copy = lastGoodBundlePath(bundle);
  return {
    name: 'engine-bundle-last-good',
    setup(build) {
      build.onEnd((result) => {
        try {
          if (result.errors?.length) {
            if (fs.existsSync(copy)) fs.copyFileSync(copy, bundle);
            return;
          }
          fs.copyFileSync(bundle, copy);
        } catch {
          // A copy that cannot be written only costs the restore; the watcher and the running engine are unaffected.
        }
      });
    },
  };
}

/**
 * Builds the engine bundle and keeps it built, without restarting anything. Answers null when the first build failed,
 * so the caller can fall back to the TypeScript sources; otherwise `{ bundle, stop() }` with the watcher running.
 * esbuild is imported here rather than at the top of the module: the launcher installs stale dependencies before it
 * loads esbuild, so it must not be loaded from here first.
 */
export async function watchEngineBundle(root, { log = console.log } = {}) {
  const { context } = await import('esbuild');
  const bundle = engineBundlePath(root);
  const notice = createRebuildNotice({ log });
  const buildContext = await context({
    ...engineBuildOptions(root, bundle),
    plugins: [keepLastGoodBundle(bundle), rebuildNoticePlugin(notice)],
  });
  const built = await buildContext.rebuild();
  if (built.errors.length || !fs.existsSync(bundle)) {
    notice.stop();
    await buildContext.dispose();
    return null;
  }
  await buildContext.watch();
  return {
    bundle,
    stop() {
      notice.stop();
      void buildContext.dispose();
    },
  };
}
