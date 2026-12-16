export interface ClarifyQuestion {
  question: string;
  answer: string;
}

const sectionName = /^(?:[\w-]+ )?(?:Clarifying )?(?:Q\s*&\s*A|Questions (?:and|&) Answers)$|^Clarifying Questions$/i;
const label = /^\s*(?:[-*] |\d+[.)] )?(?:(\*\*|__)(Q(?:uestion)?|A(?:nswer)?)\s*(\d*)(?::\1|\1:)|(Q(?:uestion)?|A(?:nswer)?)\s*(\d*):)[ \t]*(.*)$/i;

/** Read only explicit, complete pairs in the Clarifying Q&A section of the artifact. */
export function clarifyQuestions(markdown: string): ClarifyQuestion[] {
  const pairs: ClarifyQuestion[] = [];
  let section = 0;
  let fence = '';
  let number = '';
  let question: string[] = [];
  let answer: string[] | null = null;

  function finish() {
    const q = question.join('\n').trim();
    const a = answer?.join('\n').trim();
    if (q && a) pairs.push({ question: q, answer: a });
    question = [];
    answer = null;
  }

  for (const line of markdown.replace(/<!--[\s\S]*?(?:-->|$)/g, '').split(/\r?\n/)) {
    const block = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence || block) {
      if (!fence && block) fence = block[1];
      else if (block?.[1].startsWith(fence) && !block[2].trim()) fence = '';
      (answer ?? (question.length ? question : null))?.push(line);
      continue;
    }
    const heading = /^ {0,3}(#{1,6})\s+(.+?)(?:\s+#+)?\s*$/.exec(line);
    if (!section) {
      if (heading && sectionName.test(heading[2])) section = heading[1].length;
      continue;
    }
    if (heading && heading[1].length <= section) break;
    const marker = label.exec(heading?.[2] ?? line);
    if (marker) {
      const kind = marker[2] ?? marker[4];
      const index = marker[3] ?? marker[5];
      const text = marker[6];
      if (kind[0].toUpperCase() === 'Q') {
        finish();
        number = index;
        question = [text];
      } else if (question.length && !answer && index === number) {
        answer = [text];
      } else {
        finish();
      }
    } else if (heading) {
      finish();
    } else if (answer) {
      answer.push(line);
    } else if (question.length) {
      question.push(line);
    }
  }
  finish();
  return pairs;
}
