import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Guard for the UI kit (see ./README.md). Hand-rolled icon-only buttons and panel-collapse controls drift apart
 * (different arrows, different click behaviour), so new ones are refused: use IconButton / CollapseToggle.
 * The table lists the legacy files that still carry some; their count may only go down. When you migrate one,
 * lower or delete its entry. Do NOT raise a number to make this pass.
 */
const LEGACY: Record<string, number> = {
  'components/Artifacts.svelte': 1,
  'components/ArtifactViewer.svelte': 4,
  'components/AskCard.svelte': 1,
  'components/ChatView.svelte': 6,
  'components/ClearSessionDialog.svelte': 1,
  'components/Composer.svelte': 1,
  'components/CopilotAppImport.svelte': 1,
  'components/ModelSwitchDialog.svelte': 1,
  'components/PrComments.svelte': 1,
  'components/ReviewsPage.svelte': 2,
  'components/RunControl.svelte': 1,
  'openspec/EnvLines.svelte': 3,
};

const RAW = /ws-btn-icon|class="icon-btn|hz-collapse|hz-strip-btn/g;
const lib = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function svelteFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return name === 'ui' ? [] : svelteFiles(full);
    return full.endsWith('.svelte') ? [full] : [];
  });
}

describe('UI kit', () => {
  it('has no new hand-rolled icon buttons or collapse controls outside lib/ui', () => {
    const over: string[] = [];
    for (const file of svelteFiles(lib)) {
      const rel = path.relative(lib, file).split(path.sep).join('/');
      const found = (readFileSync(file, 'utf8').match(RAW) ?? []).length;
      const allowed = LEGACY[rel] ?? 0;
      if (found > allowed) over.push(`${rel}: ${found} raw (allowed ${allowed})`);
    }
    expect(over, 'Use IconButton / CollapseToggle from lib/ui instead (see lib/ui/README.md)').toEqual([]);
  });
});
