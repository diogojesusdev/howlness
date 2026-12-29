/**
 * A message the user sends while the agent works joins the running turn. The note in front of it tells the agent that it
 * adds to the task instead of replacing it, and carries the queue item's id: PI identifies a steering message only by its
 * text, and the engine has to know which one was read or take back one that was not.
 */

const OPENING = /^<mid_task_message id="([\w-]+)">/;

export function midTaskPrompt(id: string, text: string, canPlan: boolean): string {
  return [
    `<mid_task_message id="${id}">`,
    'The user sent the message below while you were working. It adds to the request you are working on and does not replace it, unless it says to stop or to change direction.',
    '- If it is a question, answer it briefly in your next text, then go on with the task in this same turn.',
    '- If it is a correction, apply it from now on.',
    `- If it is more work, or something for later ("when you are done, …"), ${canPlan ? 'add it to the todo list with todo_write and' : 'keep it in mind and'} do it when its turn comes.`,
    'Finish the original request as well before you end the turn.',
    '</mid_task_message>',
    '',
    text,
  ].join('\n');
}

/** The queue item a prompt written by `midTaskPrompt` belongs to, or null for any other text. */
export function midTaskId(text: string): string | null {
  return OPENING.exec(text)?.[1] ?? null;
}

/** ACP continuation is a new turn. Never replay a possibly side-effecting request as a fresh instruction. */
export function continuationNote(previous: string): string {
  return [
    'The user interrupted this session. Give the new user message and its notes priority over the earlier request.',
    'Inspect completed work, running commands and external side effects before continuing. Do not repeat completed actions.',
    'Continue only the remaining work compatible with the new instructions. Earlier request for context only:',
    previous.trim().split(/\r\n?|\n/).map(line => '> ' + line).join('\n') || '> See the preceding turn and its attachments.',
  ].join('\n');
}
