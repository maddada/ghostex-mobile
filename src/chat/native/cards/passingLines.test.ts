/**
 * Run with `bun test src/chat/native/cards/passingLines.test.ts`. Nothing that comes and goes stands between the Inbox
 * and the chat box (`PassingLines.tsx`): with an Inbox the band under it leaves those cards out, and the chat box's own
 * lines go to the place above it.
 */

declare const test: (name: string, body: () => void) => void;
declare const expect: (value: unknown) => { toBe(expected: unknown): void };

// PillsStrip first, as in noticeOutsideTranscript.test.tsx.
await import('./PillsStrip');
const { chatCardsShown, chatErrorCardsShown } = await import('./NativeChatCards');
const { passingPlace } = await import('./PassingLines');

const withCard = (tone: string) => ({ composerCards: [{ id: 'branchChanged', tone, title: 'Branch changed' }] }) as never;

test('a passing card is under the Inbox in no chat, and by the box in a chat without an Inbox', () => {
  expect(chatCardsShown(withCard('info'), true)).toBe(false);
  expect(chatCardsShown(withCard('info'), false)).toBe(true);
  expect(chatErrorCardsShown(withCard('warning'))).toBe(true);
});

test("the chat box's lines reach the place above the Inbox, and an unchanged one draws nothing again", () => {
  const place = passingPlace();
  let changes = 0;
  const stop = place.subscribe(() => changes++);
  place.show('Dictate');
  place.show('Dictate');
  expect(place.current()).toBe('Dictate');
  expect(changes).toBe(1);
  place.show(null);
  expect(place.current()).toBe(null);
  expect(changes).toBe(2);
  stop();
  place.show('Dictate');
  expect(changes).toBe(2);
});
