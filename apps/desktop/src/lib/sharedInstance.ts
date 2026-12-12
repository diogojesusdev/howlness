/**
 * One instance per page, however many copies of the module are loaded.
 *
 * The dev server can serve one source file under several URLs (`store.svelte.ts` and `store.svelte.ts?t=…` after
 * hot updates whose boundary was a full reload). The browser treats each URL as its own module, so each would build
 * its own store: main.ts boots one while a component reads another that never booted, and the rail says
 * "Nothing added yet" next to a header that knows the workspace. Keeping the instance on `globalThis` makes every
 * copy of the module share the first one. A full page load starts clean, so a store edit still takes effect.
 */
export function sharedInstance<T>(key: string, create: () => T): T {
  const slot = globalThis as unknown as Record<string, unknown>;
  const name = `__howlness_${key}`;
  if (!(name in slot)) slot[name] = create();
  return slot[name] as T;
}
