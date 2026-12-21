<script lang="ts">
/**
 * The page's wait state while the engine boots: the same lockup as the Electron splash (`electron/splash.ts`) — two
 * counter-rotating accent rings around the ◇ mark, the letter-spaced wordmark and one muted status line — brought
 * into the page so the window reads as one app from the first frame. It is a wait, not progress: the text says the
 * engine is starting and nothing claims a percentage.
 *
 * `pane` is the same mark for a wait inside the page (a session's conversation being read): smaller, without the
 * wordmark, and held back a moment so a quick read shows nothing rather than a flash.
 */
let { status = 'Starting the engine…', pane = false }: { status?: string; pane?: boolean } = $props();
</script>

<div class="hl-loading" class:pane>
  <div class="hl-loading-mark" aria-hidden="true">
    <span class="hl-loading-ring"></span>
    <span class="hl-loading-ring slow"></span>
    <span class="hl-loading-glyph">◇</span>
  </div>
  {#if !pane}<p class="hl-loading-name" aria-hidden="true">howlness</p>{/if}
  <p class="hl-loading-status" role="status">{status}</p>
</div>

<style>
  .hl-loading {
    display: grid;
    place-items: center;
    align-content: center;
    height: 100%;
    min-height: 0;
    padding: 24px;
    gap: 20px;
  }
  .hl-loading p { margin: 0; }
  /* The wordmark and the status read as one caption under the mark. */
  .hl-loading .hl-loading-status { margin-top: -10px; }
  .hl-loading-mark {
    position: relative;
    display: grid;
    place-items: center;
    width: 96px;
    height: 96px;
  }
  .hl-loading-ring {
    position: absolute;
    inset: 0;
    border-radius: 50%;
    border: 2px solid color-mix(in srgb, var(--accent) 16%, transparent);
    border-top-color: var(--accent);
    animation: hl-loader-spin 1s linear infinite;
  }
  .hl-loading-ring.slow {
    inset: 11px;
    border-width: 1.5px;
    border-top-color: color-mix(in srgb, var(--accent) 55%, transparent);
    animation-duration: 1.8s;
    animation-direction: reverse;
  }
  .hl-loading-glyph {
    font-size: 2.25rem;
    line-height: 1;
    color: var(--accent);
    animation: hl-loader-pulse 1.6s ease-in-out infinite;
  }
  .hl-loading-name {
    font: 600 0.875rem var(--sans);
    letter-spacing: 0.32em;
    padding-left: 0.32em;
    text-transform: uppercase;
    color: var(--text-bright);
  }
  .hl-loading-status {
    font: 0.875rem var(--sans);
    color: var(--muted);
  }
  .hl-loading.pane { animation: hl-loader-in 0.2s ease-out 0.15s both; }
  .pane .hl-loading-mark { width: 56px; height: 56px; }
  .pane .hl-loading-ring.slow { inset: 7px; }
  .pane .hl-loading-glyph { font-size: 1.25rem; }
  .hl-loading.pane .hl-loading-status { margin-top: -4px; font-size: 0.75rem; }
  @keyframes hl-loader-in { from { opacity: 0; } }
  @keyframes hl-loader-spin { to { transform: rotate(360deg); } }
  @keyframes hl-loader-pulse {
    0%, 100% { opacity: 0.55; transform: scale(0.94); }
    50% { opacity: 1; transform: scale(1.04); }
  }
  /* Like the splash: slow the marks rather than stilling them, so a wait still reads as working with motion reduced. */
  @media (prefers-reduced-motion: reduce) {
    .hl-loading-ring,
    .hl-loading-glyph { animation-duration: 4s; }
  }
</style>
