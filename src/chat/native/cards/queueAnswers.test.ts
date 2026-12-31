import { inCardOrder, queueAnswersPerLine } from './queueAnswers';

// The globals `bun test` gives a test file, typed here for `bunx tsc --noEmit` (the repo has no test types).
declare const describe: (name: string, body: () => void) => void;
declare const test: (name: string, body: () => void) => void;
declare const expect: (value: unknown) => { toBe(expected: unknown): void; toEqual(expected: unknown): void };

type Answer = { label: string; queues?: boolean };
const queues = (answer: Answer) => answer.queues === true;
const QUEUE: Answer = { label: 'Queue it', queues: true };
const COMMENT: Answer = { label: 'Comment + queue' };

describe('the two queue answers of a suggestion', () => {
  test('Comment + queue stands left of Queue it, as on the card', () => {
    expect(inCardOrder([QUEUE], COMMENT, queues)).toEqual([COMMENT, QUEUE]);
    expect(inCardOrder([{ label: 'Other' }, QUEUE], COMMENT, queues).map((answer) => answer.label)).toEqual([
      'Other',
      'Comment + queue',
      'Queue it',
    ]);
  });

  test('nothing moves without a comment, and it comes last where nothing queues', () => {
    expect(inCardOrder([QUEUE], null, queues)).toEqual([QUEUE]);
    expect(inCardOrder([{ label: 'Do it' }], COMMENT, queues)).toEqual([{ label: 'Do it' }, COMMENT]);
  });

  test('they share a line only where their words fit', () => {
    const labels = [COMMENT.label, QUEUE.label];
    expect(queueAnswersPerLine(labels, 411, 1)).toBe(2);
    expect(queueAnswersPerLine(labels, 360, 1)).toBe(2);
    expect(queueAnswersPerLine(labels, 320, 1)).toBe(1);
    expect(queueAnswersPerLine(labels, 411, 1.5)).toBe(1);
    expect(queueAnswersPerLine([QUEUE.label], 411, 1)).toBe(1);
  });
});
