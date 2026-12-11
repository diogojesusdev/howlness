import { api } from './api';
import { userLabel } from './sourceControl';

class GitHubNames {
  private names = $state<Record<string, string | null>>({});
  private pending = new Set<string>();
  private queue: Array<{ host: string; login: string; key: string }> = [];
  private active = 0;

  private key(host: string, login: string): string {
    return JSON.stringify([host.toLowerCase(), login.toLowerCase()]);
  }

  remember(host: string, login: string | null | undefined, name: string | null | undefined): void {
    if (!login || !name?.trim()) return;
    this.names[this.key(host, login)] = name;
  }

  load(host: string | null | undefined, logins: Array<string | null | undefined>): void {
    if (!host) return;
    for (const login of logins) {
      if (!login) continue;
      const key = this.key(host, login);
      if (key in this.names || this.pending.has(key)) continue;
      this.pending.add(key);
      this.queue.push({ host, login, key });
    }
    this.drain();
  }

  label(host: string | null | undefined, login: string | null | undefined, name?: string | null): string {
    return userLabel(login, name || (host && login ? this.names[this.key(host, login)] : null));
  }

  private drain(): void {
    while (this.active < 4 && this.queue.length) {
      const item = this.queue.shift()!;
      this.active += 1;
      const params = new URLSearchParams({ host: item.host, login: item.login });
      void api.get<string | null>(`/api/github/user-name?${params}`).then((name) => {
        if (!(item.key in this.names)) this.names[item.key] = name;
      }).catch((error: unknown) => {
        console.warn(`Could not look up GitHub display name for ${item.login} on ${item.host}:`, error);
      }).finally(() => {
        this.pending.delete(item.key);
        this.active -= 1;
        this.drain();
      });
    }
  }
}

export const githubNames = new GitHubNames();
