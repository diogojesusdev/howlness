/** An error with an HTTP status, raised by the asset library and turned into a response by the API. */
export class AssetError extends Error {
  status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

/** Names are Copilot-compatible: lowercase, digits, single hyphens. */
export const ASSET_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/['"]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-')
    .slice(0, 64);
}

export function assertAssetName(name: string, what: string): string {
  if (!name || !ASSET_NAME.test(name)) {
    throw new AssetError(`${what} name must use lowercase letters, numbers and hyphens (got "${name}").`);
  }
  return name;
}
