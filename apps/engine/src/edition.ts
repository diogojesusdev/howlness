/**
 * Which build of howlness this is. The launcher installs one of two payloads (docs/DISTRIBUTION.md):
 * `full` (default: OpenRouter and DeepSeek through the PI SDK, and the GitHub Copilot CLI) or `copilot` (the Copilot CLI only, without
 * the PI packages, which are most of the install size). The shell reads `howlness.edition` from the payload's package.json
 * and hands it to the engine as HOWLNESS_EDITION.
 */
export type Edition = 'full' | 'copilot';

export const EDITION: Edition = process.env.HOWLNESS_EDITION?.trim().toLowerCase() === 'copilot' ? 'copilot' : 'full';
export const COPILOT_ONLY = EDITION === 'copilot';

export const PI_UNAVAILABLE = 'This is the Copilot-only install of howlness, so the OpenRouter and DeepSeek (PI) backends are not available. '
  + 'Run `npx howlness --full` to install the full edition.';
