import { resolveOpen, withOpen, type FoldMap } from './foldState';

/** Shared reactive fold state for the chat; one map per kind of piece, ids are unique across the timeline. */
function makeFolds() {
  let map = $state<FoldMap>({});
  return {
    isOpen: (id: string, fallback: boolean) => resolveOpen(map, id, fallback),
    has: (id: string) => id in map,
    set: (id: string, open: boolean) => { map = withOpen(map, id, open); },
    clear: () => { map = {}; },
  };
}

export const toolFolds = makeFolds();
export const runFolds = makeFolds();
export const thoughtFolds = makeFolds();

export function resetChatFolds() {
  toolFolds.clear();
  runFolds.clear();
  thoughtFolds.clear();
}
