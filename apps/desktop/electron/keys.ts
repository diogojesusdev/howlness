import fs from 'node:fs';
import path from 'node:path';
import { safeStorage } from 'electron';

/**
 * The OpenRouter key, encrypted with the OS (DPAPI on Windows) and kept next to
 * the engine's data. It replaces the Windows Credential Manager entry the Rust
 * shell used; a key saved there is not migrated, so it is entered once again.
 */
export class KeyStore {
  #file: string;

  constructor(dataDir: string) {
    this.#file = path.join(dataDir, 'openrouter-key.bin');
  }

  read(): string | null {
    try {
      if (!fs.existsSync(this.#file) || !safeStorage.isEncryptionAvailable()) return null;
      const value = safeStorage.decryptString(fs.readFileSync(this.#file)).trim();
      return value || null;
    } catch {
      return null;
    }
  }

  /** An empty key removes the stored one. Throws when the OS cannot encrypt. */
  write(key: string): void {
    const trimmed = key.trim();
    if (!trimmed) {
      fs.rmSync(this.#file, { force: true });
      return;
    }
    if (!safeStorage.isEncryptionAvailable()) throw new Error('the operating system cannot encrypt the key here');
    fs.mkdirSync(path.dirname(this.#file), { recursive: true });
    fs.writeFileSync(this.#file, safeStorage.encryptString(trimmed), { mode: 0o600 });
  }
}
