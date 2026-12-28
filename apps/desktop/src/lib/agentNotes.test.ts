import { describe, expect, it } from 'vitest';
import { readNote, withoutDecisions } from './agentNotes';

describe('readNote', () => {
  it('titles the next steps with what the agent says it does, whatever its phrasing', () => {
    const titles: Array<[string, string]> = [
      // From a live Copilot CLI session.
      ['I’m running the cart check first to capture the failure.', 'Running the cart check first to capture the failure'],
      ['I’m searching the project for total calculations and quantity handling.', 'Searching the project for total calculations and quantity handling'],
      ["I'll find where a payment gets created.", 'Find where a payment gets created'],
      ['Now let me check the tests:', 'Check the tests'],
      ["Great, now I'm going to run the suite again…", 'Run the suite again'],
      ['Checking the rest of checkout.', 'Checking the rest of checkout'],
      ['Let me look at `cart.ts` first.', 'Look at cart.ts first'],
    ];
    for (const [note, title] of titles) expect(readNote(note)).toMatchObject({ title, found: '', more: false });
  });

  it('gives the finding to the steps before and the plan to the steps after', () => {
    expect(readNote("Every click sends a new request, and the server charges each one. Now I'll reproduce that in a test."))
      .toMatchObject({ found: 'Every click sends a new request, and the server charges each one.', title: 'Reproduce that in a test', more: false });
    expect(readNote("The server charges each request, so I'll add a payment key.")).toMatchObject({ found: 'The server charges each request.', title: 'Add a payment key' });
  });

  it('reads a note with no plan as a finding, and never invents one from words it cannot read', () => {
    expect(readNote('Reproduced: two clicks, and the server charges twice.')).toMatchObject({ title: '', found: 'Reproduced: two clicks, and the server charges twice.' });
    expect(readNote('Vou verificar os testes.')).toMatchObject({ title: 'Vou verificar os testes', found: '' });
    expect(readNote('Nothing is wrong with the server.')).toMatchObject({ title: '', found: 'Nothing is wrong with the server.' });
  });

  it('says when a note holds more than its title and finding', () => {
    expect(readNote("I'll check two things:\n- the page\n- the server")).toMatchObject({ title: 'Check two things', more: true });
    expect(readNote("I'll check the page. The server comes later.").more).toBe(true);
  });

  it('reads a decision with its reason, in both ways agents write it', () => {
    const note = "Confirmed: it is the server.\nDecision: a payment key over disabling the button. Disabling only stops clicks on that page.\n\nNow I'll add the key.";
    expect(readNote(note)).toMatchObject({
      found: 'Confirmed: it is the server.', title: 'Add the key',
      decisions: [{ title: 'A payment key over disabling the button', why: 'Disabling only stops clicks on that page.' }],
    });
    expect(readNote('**Decision:** use a key instead of a lock, because a retry would still charge twice.').decisions)
      .toEqual([{ title: 'Use a key instead of a lock', why: 'A retry would still charge twice.' }]);
    expect(withoutDecisions(note)).toBe("Confirmed: it is the server.\n\nNow I'll add the key.");
  });

  it('takes nothing from an empty note', () => {
    expect(readNote('')).toEqual({ title: '', found: '', decisions: [], more: false });
  });
});
