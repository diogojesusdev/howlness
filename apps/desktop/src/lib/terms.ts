/**
 * What howlness's own words mean, in one plain breath: shown on hover where the thing itself is on screen, so a reader
 * picks the terms up from the work instead of from a manual (ADR-0068). Use these words in the UI, never a softer
 * synonym ("helper", "assistant").
 */
export const TERMS = {
  'sub-agent': 'A sub-agent is a separate agent that this session starts for one part of the work. It works on its own, reports back here, and then it is done.',
  session: 'A session is a conversation with its own agent and its own row in the sidebar. Sessions can start each other and ask each other things.',
  'Workspace Master': 'The Workspace Master is the session that looks after the whole workspace: it starts other sessions and hears how they end.',
  'background command': 'A background command keeps running while the agent goes on working. The agent is told when it ends.',
} as const;
