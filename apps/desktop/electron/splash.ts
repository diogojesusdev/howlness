/**
 * The small loader window shown while the main window and the engine start.
 * Nothing here imports `electron`, so vitest can exercise it.
 */

/** How long the splash may hold the main window back once the page itself is ready. */
export const SPLASH_MAX_WAIT_MS = 20_000;

export interface RevealState {
  /** The main window has painted its first frame (the page is loaded). */
  windowReady: boolean;
  /** The engine finished booting, or failed: either way the page can say something useful. */
  engineSettled: boolean;
  /** Milliseconds since the main window became ready. */
  waitedMs: number;
}

/** The splash gives way to the main window once both are ready, or after a bounded wait. */
export function shouldRevealWindow(state: RevealState, maxWaitMs = SPLASH_MAX_WAIT_MS): boolean {
  if (!state.windowReady) return false;
  return state.engineSettled || state.waitedMs >= maxWaitMs;
}

/** The splash page: self-contained (no network, no preload), same palette as the app. */
export function splashHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>howlness</title>
<style>
  :root { --bg: #1f1b18; --fg: #efe6d8; --muted: #9a8f80; --accent: #e0b865; }
  * { box-sizing: border-box; }
  html, body { margin: 0; height: 100%; background: var(--bg); color: var(--fg); overflow: hidden;
    font-family: 'Segoe UI', system-ui, sans-serif; user-select: none; -webkit-app-region: drag; }
  body { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 18px;
    border: 1px solid #3a322b; }
  .mark { position: relative; width: 76px; height: 76px; display: grid; place-items: center; }
  .ring { position: absolute; inset: 0; border-radius: 50%; border: 2px solid rgba(224, 184, 101, 0.16);
    border-top-color: var(--accent); animation: spin 1s linear infinite; }
  .ring.slow { inset: 9px; border-width: 1.5px; border-top-color: rgba(224, 184, 101, 0.55);
    animation-duration: 1.8s; animation-direction: reverse; }
  .glyph { font-size: 30px; color: var(--accent); animation: pulse 1.6s ease-in-out infinite; }
  .name { letter-spacing: 0.32em; font-size: 13px; font-weight: 600; padding-left: 0.32em; }
  .status { font-size: 12px; color: var(--muted); min-height: 16px; }
  @keyframes spin { to { transform: rotate(360deg); } }
  @keyframes pulse { 0%, 100% { opacity: 0.55; transform: scale(0.94); } 50% { opacity: 1; transform: scale(1.04); } }
  @media (prefers-reduced-motion: reduce) { .ring, .glyph { animation-duration: 4s; } }
</style>
</head>
<body>
  <div class="mark"><div class="ring"></div><div class="ring slow"></div><div class="glyph">◇</div></div>
  <div class="name">HOWLNESS</div>
  <div class="status" id="status">Starting…</div>
<script>
  function setStatus(text) { document.getElementById('status').textContent = text; }
</script>
</body>
</html>`;
}
