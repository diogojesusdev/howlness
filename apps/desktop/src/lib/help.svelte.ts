/**
 * The one-time introductions (`components/HowItWorks.svelte`): which ones the user closed. Kept on this machine; the
 * "?" menu brings them all back.
 */
const KEY = 'howlness.introsClosed';

function stored(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

class Help {
  closed = $state<string[]>(stored());
  #save(next: string[]): void {
    this.closed = next;
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      // storage can be unavailable: they stay closed until the window closes
    }
  }
  close(id: string): void {
    if (!this.closed.includes(id)) this.#save([...this.closed, id]);
  }
  open(id: string): void {
    this.#save(this.closed.filter((entry) => entry !== id));
  }
  showAll(): void {
    this.#save([]);
  }
}

export const help = new Help();
