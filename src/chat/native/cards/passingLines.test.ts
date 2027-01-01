/**
 * Run with `bun test src/chat/native/cards/passingLines.test.ts`. Nothing that comes and goes stands between the Inbox
 * and the chat box (`PassingLines.tsx`): the cards and the chat box's own lines all go to the place above the Inbox.
 */

declare const test: (name: string, body: () => void) => void;
declare const expect: (value: unknown) => { toBe(expected: unknown): void };

// PillsStrip first, as in noticeOutsideTranscript.test.tsx.
await import('./PillsStrip');
const { cardsUnderErrorsShown, chatCardsShown, chatErrorCardsShown } = await import('./NativeChatCards');
const { passingPlace } = await import('./PassingLines');

const withCard = (tone: string) => ({ composerCards: [{ id: 'branchChanged', tone, title: 'Branch changed' }] }) as never;

test('Branch changed stands before the cards that wait for the user, under the error banners', () => {
  expect(chatCardsShown(withCard('info'))).toBe(false);
  expect(cardsUnderErrorsShown(withCard('info'))).toBe(true);
  expect(cardsUnderErrorsShown(withCard('warning'))).toBe(false);
  expect(chatErrorCardsShown(withCard('warning'))).toBe(true);
});

test("the chat box's lines reach the place above the Inbox, and an unchanged one draws nothing again", () => {
  const place = passingPlace();
  let changes = 0;
  const stop = place.subscribe(() => changes++);
  place.show('Dictate', true);
  place.show('Dictate', true);
  expect(place.current()).toBe('Dictate');
  expect(place.shown()).toBe(true);
  expect(changes).toBe(1);
  // Closed, a card stays handed over and takes no room.
  place.show('Dictate', false);
  expect(place.current()).toBe('Dictate');
  expect(place.shown()).toBe(false);
  place.show(null, false);
  expect(place.current()).toBe(null);
  expect(changes).toBe(3);
  stop();
  place.show('Dictate', true);
  expect(changes).toBe(3);
});
