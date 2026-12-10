import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach } from 'vitest';

// Unit tests must not see the developer's real Copilot CLI folder (~/.copilot):
// point it at a folder that exists but holds nothing. Tests that need one set
// COPILOT_HOME themselves, and then point it back here.
//
// Running, not just returning, matters here: vitest can reuse a worker for several
// test files, and a file that builds its own fake Copilot home sets COPILOT_HOME
// to its temp folder and then deletes that folder. Measured once at import time,
// the rest of the suite then saw a real home.
function sandbox(): void {
  const home = path.join(os.tmpdir(), 'howlness-tests-no-copilot-home');
  try {
    fs.mkdirSync(home, { recursive: true });
  } catch {
    // A home that cannot be created is still a home that is not ~/.copilot.
  }
  process.env.COPILOT_HOME = home;
}

// Run before and after every test file's setup, so a leftover value is replaced again.
sandbox();
afterEach(() => {
  sandbox();
});
