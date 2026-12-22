/**
 * How the whole window is drawn, kept on this machine: the text size, and calm view (the sidebar and the side panel
 * folded away while you read). Text size only scales the type tokens and the control heights tied to them
 * (`--type-scale` in `theme/tokens.css`), so every screen that uses the tokens follows.
 */
export type TextSize = 'compact' | 'normal' | 'large';
export const TEXT_SIZES: ReadonlyArray<{ value: TextSize; label: string; scale: number }> = [
  { value: 'compact', label: 'Compact', scale: 0.94 },
  { value: 'normal', label: 'Normal', scale: 1 },
  { value: 'large', label: 'Large', scale: 1.12 },
];
const KEY = 'howlness.textSize';

function stored(): TextSize {
  try {
    const value = localStorage.getItem(KEY);
    return TEXT_SIZES.some((size) => size.value === value) ? (value as TextSize) : 'normal';
  } catch {
    return 'normal';
  }
}

class ViewSettings {
  textSize = $state<TextSize>(stored());
  /** Off again on every start: a window that opens without its sidebar would look broken. */
  calm = $state(false);

  apply(): void {
    const scale = TEXT_SIZES.find((size) => size.value === this.textSize)!.scale;
    if (scale === 1) document.documentElement.style.removeProperty('--type-scale');
    else document.documentElement.style.setProperty('--type-scale', String(scale));
  }
  setTextSize(next: TextSize): void {
    this.textSize = next;
    try {
      localStorage.setItem(KEY, next);
    } catch {
      // storage can be unavailable: the size still holds until the window closes
    }
    this.apply();
  }
  toggleCalm(): void {
    this.calm = !this.calm;
  }
}

export const view = new ViewSettings();
