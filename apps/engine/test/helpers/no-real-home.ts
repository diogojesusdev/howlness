import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach } from 'vitest';

// Tests must never see a developer's real homes:
// - `~/.copilot`, the Copilot CLI's folder, is pointed at a folder that exists but holds nothing. Tests that need one
//   set COPILOT_HOME themselves, and then point it back here (the `afterEach` below).
// - `HOWLNESS_HOME` is removed and `HOWLNESS_DATA_DIR` points at a scratch folder, because a shell started from the
//   app carries both. A run from such a shell put its fixtures into the user's real `~/.howlness/customize`, and read
//   them back: the agent, skill and MCP tests then failed on whatever a previous run had left there. With the home
//   variable gone, `howlnessHome()` falls back inside the data folder of the test that set one.
//   The engine itself also refuses the real folders under a test runner (`refuseRealFolderInTests` in src/paths.ts),
//   so a run that bypasses this file fails instead of writing into them.
//
// These two are set once, at setup, not before every test: several files set them in `beforeAll`, and a per-test
// reset would take the folder away from the tests that follow in the same file. The Copilot home is reset every
// time instead, since a test that builds its own deletes it afterwards, and vitest can reuse a worker for several
// files: measured once at import time, the rest of the suite then saw a real home. The data folder is put back only
// when a test left it unset.
function sandbox(): void {
  const home = path.join(os.tmpdir(), 'howlness-tests-no-copilot-home');
  try {
    fs.mkdirSync(home, { recursive: true });
  } catch {
    // A home that cannot be created is still a home that is not the developer's.
  }
  process.env.COPILOT_HOME = home;
}

function sandboxHowlness(): void {
  const data = path.join(os.tmpdir(), 'howlness-tests-data');
  try {
    fs.mkdirSync(data, { recursive: true });
  } catch {
    // Same: whatever folder it ends up being, it is not %APPDATA%/com.howlness.app.
  }
  process.env.HOWLNESS_DATA_DIR = data;
  delete process.env.HOWLNESS_HOME;
}

sandbox();
sandboxHowlness();
afterEach(() => {
  sandbox();
  // Many files end with `delete process.env.HOWLNESS_DATA_DIR`. That would leave the next code to run, a test or a
  // late callback, with no data folder, and the home would then be the real `~/.howlness`.
  if (!process.env.HOWLNESS_DATA_DIR?.trim()) sandboxHowlness();
});
