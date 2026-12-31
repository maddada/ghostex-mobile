// The globals `bun test` gives a test file, typed here for `bunx tsc --noEmit` (the repo has no test types).
type Matchers = { toBe(expected: unknown): void; toEqual(expected: unknown): void; not: Matchers };
declare const test: (name: string, body: () => void) => void;
declare const expect: (value: unknown) => Matchers;

import type { ChatDocument } from '../../rust/document';
import { replyWorkCards, replyWorkCardsSignature, transcriptFlags, transcriptFlagsSignature } from './context';

/** The fields of the document `read` looks at. */
function fieldsRead(read: (document: ChatDocument) => unknown): Set<string> {
  const fields = new Set<string>();
  const filled: { [field: string]: unknown } = {
    chatLook: { senderNames: true },
    replySender: { name: 'Claude' },
    optionLabels: { model: 'Opus' },
    workCards: [{ key: 'card', anchorId: 'message' }],
    quietView: { stretches: [{ key: 'line', start: 0, end: 1, cards: ['card'] }] },
  };
  read(
    new Proxy(filled, {
      get(target, field) {
        if (typeof field === 'string') fields.add(field);
        return target[field as string];
      },
    }) as unknown as ChatDocument,
  );
  return fields;
}

test('the messages hear of every value their flags are made from', () => {
  const watched = fieldsRead(transcriptFlagsSignature);
  watched.delete('toJSON');
  const missing = [...fieldsRead(transcriptFlags)].filter((field) => !watched.has(field));
  expect(missing).toEqual([]);
  const watchedCards = fieldsRead(replyWorkCardsSignature);
  expect([...fieldsRead(replyWorkCards)].filter((field) => !watchedCards.has(field))).toEqual([]);
});

test('Boosts that arrive after the chat opened change the flags', () => {
  const before = { boosts: null } as unknown as ChatDocument;
  const after = { boosts: { pill: {} } } as unknown as ChatDocument;
  expect(transcriptFlagsSignature(after)).not.toBe(transcriptFlagsSignature(before));
  expect(transcriptFlags(after).canSaveAsBoost).toBe(true);
});

test('a running workflow whose clocks move does not redraw every message, a new one does', () => {
  const at = (cards: { [id: string]: unknown }) =>
    transcriptFlagsSignature({ workflowCards: cards } as unknown as ChatDocument);
  expect(at({ one: { elapsed: '2s' } })).toBe(at({ one: { elapsed: '1s' } }));
  expect(at({ one: { elapsed: '2s' }, two: {} })).not.toBe(at({ one: { elapsed: '2s' } }));
});
