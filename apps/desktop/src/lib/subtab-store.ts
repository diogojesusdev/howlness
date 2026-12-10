/** Remembers the last chosen sub-tab per Configure tab (best effort, never throws). */
export function loadSubtab(key: string): string {
  try { return localStorage.getItem(`howlness.configure.sub.${key}`) ?? ''; } catch { return ''; }
}
export function saveSubtab(key: string, value: string): void {
  try { localStorage.setItem(`howlness.configure.sub.${key}`, value); } catch { /* ignore */ }
}
