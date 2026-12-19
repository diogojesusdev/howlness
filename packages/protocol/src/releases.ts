/** Owner and repository of howlness on GitHub: its releases carry the notes the app shows. */
export const HOWLNESS_REPO = 'diogojesusdev/howlness';

/** One published GitHub release of howlness, as the app's release-notes dialog reads it. */
export interface AppRelease {
  /** The x.y.z version, without the tag's leading `v`. */
  version: string;
  /** The git tag on GitHub, e.g. `v0.1.252`. */
  tag: string;
  /** The release title. */
  name: string;
  /** The release notes in Markdown (the release body on GitHub). */
  notes: string;
  /** The GitHub release page. */
  url: string;
  /** When GitHub published it, ISO time; null when the release has none. */
  publishedAt: string | null;
}
