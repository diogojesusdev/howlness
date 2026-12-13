import { describe, expect, it } from 'vitest';
import { pinPiPackageDir } from '../src/sessions.js';

describe('pinPiPackageDir', () => {
  it("sets PI's package folder once, from what PI itself reports", () => {
    const env: NodeJS.ProcessEnv = {};
    let calls = 0;
    pinPiPackageDir({ getPackageDir: () => { calls += 1; return 'C:\\app\\node_modules\\pi'; } }, env);
    pinPiPackageDir({ getPackageDir: () => { calls += 1; return 'elsewhere'; } }, env);
    expect(env.PI_PACKAGE_DIR).toBe('C:\\app\\node_modules\\pi');
    expect(calls).toBe(1);
  });

  it('leaves a folder the user chose alone, and survives PI failing to find one', () => {
    const chosen: NodeJS.ProcessEnv = { PI_PACKAGE_DIR: '/nix/store/pi' };
    pinPiPackageDir({ getPackageDir: () => 'other' }, chosen);
    expect(chosen.PI_PACKAGE_DIR).toBe('/nix/store/pi');
    const broken: NodeJS.ProcessEnv = {};
    pinPiPackageDir({ getPackageDir: () => { throw new Error('no package.json'); } }, broken);
    expect(broken.PI_PACKAGE_DIR).toBeUndefined();
  });
});
