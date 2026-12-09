import os from 'node:os';
import path from 'node:path';

// Unit tests must not see the developer's real Copilot CLI folder (~/.copilot):
// point it at a folder that does not exist. Tests that need one set COPILOT_HOME themselves.
process.env.COPILOT_HOME = path.join(os.tmpdir(), 'howlness-tests-no-copilot-home');
