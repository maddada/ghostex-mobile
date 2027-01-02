/**
 * Run with `bun test src/chat/native/cards/passingLines.test.ts`. Nothing that comes and goes stands between the Inbox
 * and the chat box (`PassingLines.tsx`): the cards and the chat box's own lines all go to the place above the Inbox.
 */

declare const test: (name: string, body: () => void) => void;
declare const expect: (value: unknown) => { toBe(expected: unknown): void };

// PillsStrip first, as in noticeOutsideTranscript.test.tsx.
await import('./PillsStrip');
const { cardsUnderErrorsShown, chatCardsShown, chatErrorCardsShown } = await import('./NativeChatCards');
const { passingPlace, restingPlace } = await import('./PassingLines');
const { questionRoom } = await import('./QuestionCard');
const { dockFloor } = await import('./WorkCards');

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
  place.show('Dictate', true, null);
  place.show('Dictate', true, null);
  expect(place.current()).toBe('Dictate');
  expect(place.shown()).toBe(true);
  expect(changes).toBe(1);
  // Closed, a card stays handed over and takes no room.
  place.show('Dictate', false, null);
  expect(place.current()).toBe('Dictate');
  expect(place.shown()).toBe(false);
  place.show(null, false, null);
  expect(place.current()).toBe(null);
  expect(changes).toBe(3);
  stop();
  place.show('Dictate', true, null);
  expect(changes).toBe(3);
});

test('a question that takes the place of the chat box is not one of the cards above the Inbox', () => {
  const question = { questionCard: { visible: true }, prompt: { kind: 'question' } } as never;
  expect(chatCardsShown(question)).toBe(false);
  expect(cardsUnderErrorsShown(question)).toBe(true);
  // Another prompt leaves the chat box, so its card stands above the Inbox.
  const plan = { questionCard: { visible: true }, prompt: { kind: 'plan' } } as never;
  expect(chatCardsShown(plan)).toBe(true);
});

test('the suggestions list alone counts as shown, and the other lines take no room for it', () => {
  const place = passingPlace();
  place.show('closed cards', false, 'list');
  expect(place.shown()).toBe(true);
  expect(place.linesShown()).toBe(false);
});

test('too tall, the lines rest at their end, but never past the top of the suggestions list', () => {
  expect(restingPlace(300, 400, null)).toBe(0);
  expect(restingPlace(500, 200, null)).toBe(300);
  // The list begins under a card of 120 points and is taller than what is left: its first row is at the top.
  expect(restingPlace(500, 200, 120)).toBe(120);
  // It fits: the end, which shows all of it.
  expect(restingPlace(320, 200, 200)).toBe(120);
});

test('a question in the place of the chat box fits over the keyboard, with the least of the Inbox above it', () => {
  const both = (room: number) => JSON.stringify({ room, dockGivesWay: false });
  const alone = (room: number) => JSON.stringify({ room, dockGivesWay: true });
  const at = (view: number, column: number, dock: number) => JSON.stringify(questionRoom(view, column, dock));
  // No keyboard: the band's share of the view.
  expect(at(800, 740, 89)).toBe(both(480));
  // A keyboard of 300 makes only the column lower.
  expect(at(800, 440, 89)).toBe(both(351));
  expect(at(800, 440, 0)).toBe(both(440));
  // A phone on its side with the keyboard up: no room for both, so the Inbox gives way.
  expect(at(412, 120, 89)).toBe(alone(120));
  expect(at(412, 218, 89)).toBe(alone(218));
  expect(at(500, 268, 89)).toBe(alone(268));
  expect(at(412, 269, 89)).toBe(both(180));
  // Without an Inbox nothing gives way, however low it is.
  expect(at(360, 90, 0)).toBe(both(90));
});

test("the Inbox keeps its bar when room is short, but the chat box comes first", () => {
  expect(dockFloor(46, undefined)).toBe(undefined);
  expect(dockFloor(46, 300)).toBe(46);
  // A phone on its side with the keyboard up: what is left over the chat box, or nothing.
  expect(dockFloor(46, 20)).toBe(20);
  expect(dockFloor(46, -30)).toBe(0);
});
