import type { LocalEnvLink } from '@howlness/protocol';

/**
 * What part of the Code section (`ChangeRepos`) to draw on its own, for the Change graph: the section's header (the
 * environment tabs, adding repos, creating the missing worktrees, the suggestions, the services of no repo), or one repo, whole or in part.
 * Without a focus the section draws everything, as OpenSpec progress shows it.
 */
export type CodeFocus =
  | { part: 'head' }
  | {
    part: 'repo';
    /** The repo's name, as the change's repos give it. */
    repo: string;
    /**
     * `env`: its services and links; `pr`: its pull request line; `lane`: the Change graph's lane box — its line
     * without the runbook, then its Local env and K8s env rows (both at once, with their start/stop popovers and a
     * runbook per environment); `rest`: what the lane box does not draw of the repo — its full env rows and its pull
     * request comments — without its line again. The detail panel of a graph item adds what the item does not show.
     * `head` is the repo's line alone, the lane box of a repo whose env.json says nothing.
     */
    show: 'env' | 'pr' | 'lane' | 'rest' | 'head';
    /** Only these links (by id): the rows a lane's Link dot or the line the graph draws between two branches shows. */
    links?: Array<LocalEnvLink['id']>;
    /** Links already shown with their controls in another lane's open detail: listed for context, without a second control. */
    passiveLinks?: Array<LocalEnvLink['id']>;
  };
