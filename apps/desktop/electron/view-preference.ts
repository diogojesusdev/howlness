import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export type ViewPreference = 'desktop' | 'browser';

export class ViewPreferenceStore {
  constructor(private readonly file: string) {}

  read(): ViewPreference {
    let text: string;
    try {
      text = fs.readFileSync(this.file, 'utf8');
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') return 'desktop';
      throw error;
    }
    const data: unknown = JSON.parse(text);
    if (!data || typeof data !== 'object' || !('view' in data) || (data.view !== 'desktop' && data.view !== 'browser')) {
      throw new Error('Invalid startup interface preference');
    }
    return data.view;
  }

  write(view: ViewPreference): void {
    const temp = path.join(path.dirname(this.file), `.view-${crypto.randomUUID()}.tmp`);
    try {
      fs.writeFileSync(temp, JSON.stringify({ view }), { flag: 'wx' });
      fs.renameSync(temp, this.file);
    } finally {
      if (fs.existsSync(temp)) fs.unlinkSync(temp);
    }
  }
}
