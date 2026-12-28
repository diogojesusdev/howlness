/**
 * Whether the session's plan strip is open under the header. Folded, the header's plan chip stands for it. One value for
 * every session, so a reader who opens it on one session finds it open on the next. It is deliberately not persisted:
 * a reload folds it again.
 */
export const planDisclosure = $state({ open: false });
