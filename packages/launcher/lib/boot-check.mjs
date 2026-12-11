import { outputTail, run } from './proc.mjs';

/**
 * Starts the payload's engine once in a throwaway data folder (`electron <appDir> --check-boot`, exits 0 when the engine
 * answered). A version that fails this never becomes active.
 */
export async function bootCheck(ctx, exe, appDir) {
  const env = { ...ctx.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const result = await run(exe, [appDir, '--check-boot'], { cwd: appDir, env, timeoutMs: ctx.bootCheckTimeoutMs });
  if (result.code === 0) return { ok: true, message: 'ok' };
  const reason = result.timedOut ? 'did not finish in time' : `exited with code ${result.code}`;
  return { ok: false, message: `the boot check ${reason}\n${outputTail(result)}`.trim() };
}
