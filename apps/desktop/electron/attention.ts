import type { DesktopAttention } from '@howlness/protocol';

/**
 * What the OS shows of howlness' attention numbers (ADR-0056). Nothing here imports `electron`: `planBadge` decides
 * what each platform shows and `renderOverlay` draws the Windows taskbar overlay as raw pixels, so vitest can check
 * both without a window. `badge.ts` only hands the result to Electron.
 */

export type OverlayKind = 'waiting' | 'unread';

/** Colours of the overlay, from src/lib/theme/tokens.css (a test keeps them in step): the rail's amber "asks you" and red. */
export const OVERLAY_COLORS = {
  ring: '#1f1b18', // --bg
  waiting: '#c9962e', // --warn
  waitingText: '#1f1b18', // --bg
  unread: '#b5533c', // --error
  unreadText: '#fff6e6', // --text-unread
} as const;

/** The overlay is drawn at 32 px and shown at 16: pixel-doubled, so it stays sharp at 100% and 200% display scaling. */
export const OVERLAY_SIZE = 32;

const MAX_SHOWN = 99;

/** One session waiting is a bare question mark; more say how many: ?2, and ?9+ past nine. */
export function waitingText(count: number): string {
  if (count <= 1) return '?';
  return count > 9 ? '?9+' : `?${count}`;
}

export function unreadText(count: number): string {
  return count > MAX_SHOWN ? `${MAX_SHOWN}+` : String(count);
}

/** A waiting session needs an answer before anything else can move, so it takes the single Windows overlay. */
export function overlayKind(attention: DesktopAttention): OverlayKind | null {
  if (attention.waiting > 0) return 'waiting';
  return attention.unread > 0 ? 'unread' : null;
}

/** The overlay's accessible description (and the tooltip text of the badge): everything, not just what is drawn. */
export function attentionDescription(attention: DesktopAttention): string {
  const parts = [
    attention.waiting > 0 ? `${attention.waiting} waiting for you` : '',
    attention.unread > 0 ? `${attention.unread} finished, not read` : '',
    attention.running > 0 ? `${attention.running} running` : '',
  ].filter(Boolean);
  return parts.join(', ');
}

/** The macOS Dock badge: the question count, then the unread count, so a Dock shows both: "?2 · 3". */
export function dockBadgeText(attention: DesktopAttention): string {
  const parts = [
    attention.waiting > 0 ? waitingText(attention.waiting) : '',
    attention.unread > 0 ? unreadText(attention.unread) : '',
  ].filter(Boolean);
  return parts.join(' · ');
}

export interface BadgePlan {
  /** Windows: the text drawn in the overlay's circle, or null for none. */
  overlay: { kind: OverlayKind; text: string } | null;
  /** Windows: the overlay's description. */
  description: string;
  /** Windows and macOS: the taskbar button or Dock icon shows an endless progress bar while something works. */
  working: boolean;
  /** macOS: the Dock badge text; empty clears it. */
  dockText: string;
  /** Linux: the launcher count (shown by docks that support it); 0 clears it. */
  launcherCount: number;
}

const NONE: BadgePlan = { overlay: null, description: '', working: false, dockText: '', launcherCount: 0 };

/** What each platform is asked to show. Only the fields a platform uses are filled. */
export function planBadge(platform: string, attention: DesktopAttention): BadgePlan {
  const working = attention.running > 0;
  if (platform === 'win32') {
    const kind = overlayKind(attention);
    const text = kind === 'waiting' ? waitingText(attention.waiting) : kind === 'unread' ? unreadText(attention.unread) : '';
    return { ...NONE, overlay: kind ? { kind, text } : null, description: attentionDescription(attention), working };
  }
  if (platform === 'darwin') return { ...NONE, dockText: dockBadgeText(attention), working };
  if (platform === 'linux') return { ...NONE, launcherCount: attention.waiting + attention.unread };
  return NONE;
}

// Pixel fonts: 5x7 for a lone character, 3x5 for two or three. One row per string, "#" is ink.
const FONT_5X7: Record<string, readonly string[]> = {
  '0': ['.###.', '#...#', '#..##', '#.#.#', '##..#', '#...#', '.###.'],
  '1': ['..#..', '.##..', '..#..', '..#..', '..#..', '..#..', '.###.'],
  '2': ['.###.', '#...#', '....#', '...#.', '..#..', '.#...', '#####'],
  '3': ['####.', '....#', '....#', '.###.', '....#', '....#', '####.'],
  '4': ['...#.', '..##.', '.#.#.', '#..#.', '#####', '...#.', '...#.'],
  '5': ['#####', '#....', '####.', '....#', '....#', '#...#', '.###.'],
  '6': ['..##.', '.#...', '#....', '####.', '#...#', '#...#', '.###.'],
  '7': ['#####', '....#', '...#.', '..#..', '.#...', '.#...', '.#...'],
  '8': ['.###.', '#...#', '#...#', '.###.', '#...#', '#...#', '.###.'],
  '9': ['.###.', '#...#', '#...#', '.####', '....#', '...#.', '.##..'],
  '?': ['.###.', '#...#', '....#', '...#.', '..#..', '.....', '..#..'],
};

const FONT_3X5: Record<string, readonly string[]> = {
  '0': ['###', '#.#', '#.#', '#.#', '###'],
  '1': ['.#.', '##.', '.#.', '.#.', '###'],
  '2': ['###', '..#', '###', '#..', '###'],
  '3': ['###', '..#', '###', '..#', '###'],
  '4': ['#.#', '#.#', '###', '..#', '..#'],
  '5': ['###', '#..', '###', '..#', '###'],
  '6': ['###', '#..', '###', '#.#', '###'],
  '7': ['###', '..#', '..#', '..#', '..#'],
  '8': ['###', '#.#', '###', '#.#', '###'],
  '9': ['###', '#.#', '###', '..#', '###'],
  '?': ['###', '..#', '.##', '...', '.#.'],
  '+': ['...', '.#.', '###', '.#.', '...'],
};

interface Layout { font: Record<string, readonly string[]>; scale: number; gap: number }

/** A lone character is large, two are medium and three (?9+, 99+) are small: each still fits inside the circle's ring. */
function layoutFor(length: number): Layout {
  if (length <= 1) return { font: FONT_5X7, scale: 3, gap: 0 };
  if (length === 2) return { font: FONT_3X5, scale: 3, gap: 3 };
  return { font: FONT_3X5, scale: 2, gap: 2 };
}

const RING_RADIUS = 16;
const FILL_RADIUS = 14;

const rgb = (hex: string): [number, number, number] => [
  Number.parseInt(hex.slice(1, 3), 16),
  Number.parseInt(hex.slice(3, 5), 16),
  Number.parseInt(hex.slice(5, 7), 16),
];

const coverage = (radius: number, distance: number): number => Math.min(1, Math.max(0, radius - distance + 0.5));

/**
 * The overlay as premultiplied BGRA pixels, the order `nativeImage.createFromBitmap` takes: a dark ring (so it parts
 * from the app icon on any taskbar colour), a filled circle and the text in the middle.
 */
export function renderOverlay(kind: OverlayKind, text: string): { width: number; height: number; bitmap: Buffer } {
  const size = OVERLAY_SIZE;
  const fill = rgb(OVERLAY_COLORS[kind]);
  const ring = rgb(OVERLAY_COLORS.ring);
  const ink = rgb(kind === 'waiting' ? OVERLAY_COLORS.waitingText : OVERLAY_COLORS.unreadText);
  const bitmap = Buffer.alloc(size * size * 4);

  const put = (x: number, y: number, color: [number, number, number], alpha: number): void => {
    const at = (y * size + x) * 4;
    bitmap[at] = Math.round(color[2] * alpha);
    bitmap[at + 1] = Math.round(color[1] * alpha);
    bitmap[at + 2] = Math.round(color[0] * alpha);
    bitmap[at + 3] = Math.round(255 * alpha);
  };

  const centre = size / 2;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const distance = Math.hypot(x + 0.5 - centre, y + 0.5 - centre);
      const outer = coverage(RING_RADIUS, distance);
      if (outer <= 0) continue;
      const inner = coverage(FILL_RADIUS, distance);
      const color: [number, number, number] = [0, 1, 2].map((channel) => ring[channel]! * (1 - inner) + fill[channel]! * inner) as [number, number, number];
      put(x, y, color, outer);
    }
  }

  const characters = [...text];
  const { font, scale, gap } = layoutFor(characters.length);
  const glyphs = characters.map((character) => font[character] ?? []);
  const glyphWidth = (glyphs[0]?.[0]?.length ?? 0) * scale;
  const glyphHeight = glyphs[0]?.length ? glyphs[0].length * scale : 0;
  const totalWidth = glyphs.length * glyphWidth + Math.max(0, glyphs.length - 1) * gap;
  const left = Math.floor((size - totalWidth) / 2);
  const top = Math.floor((size - glyphHeight) / 2);
  glyphs.forEach((rows, index) => {
    const originX = left + index * (glyphWidth + gap);
    rows.forEach((row, rowIndex) => {
      [...row].forEach((cell, columnIndex) => {
        if (cell !== '#') return;
        for (let dy = 0; dy < scale; dy += 1) {
          for (let dx = 0; dx < scale; dx += 1) put(originX + columnIndex * scale + dx, top + rowIndex * scale + dy, ink, 1);
        }
      });
    });
  });
  return { width: size, height: size, bitmap };
}
