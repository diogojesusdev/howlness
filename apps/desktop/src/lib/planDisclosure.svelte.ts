/**
 * Whether the session's plan panel shows its body. One value for every session, so a reader who folds the plan away on
 * one session finds it folded on the next. It is deliberately not persisted: a reload or a restart opens it again,
 * because a folded plan is a view the reader chose for now, not a setting.
 */
export const planDisclosure = $state({ open: true });
