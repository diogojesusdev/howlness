import fs from 'node:fs';
import path from 'node:path';

const MAX_BYTES = 256 * 1024;

/** Appends to logs/launcher.log (cut to its newer half past 256 KB) and optionally prints the same line. */
export function createLogger(file, { echo = false, out = (line) => process.stderr.write(`${line}\n`) } = {}) {
  const write = (level, message) => {
    const line = `${new Date().toISOString()} ${level} ${message}`;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      if (fs.existsSync(file) && fs.statSync(file).size > MAX_BYTES) {
        const text = fs.readFileSync(file, 'utf8');
        fs.writeFileSync(file, text.slice(Math.floor(text.length / 2)));
      }
      fs.appendFileSync(file, `${line}\n`);
    } catch {
      // logging must never stop the launcher
    }
    if (echo) out(message);
  };
  return {
    info: (message) => write('info', message),
    warn: (message) => write('warn', message),
    error: (message) => write('error', message),
  };
}
