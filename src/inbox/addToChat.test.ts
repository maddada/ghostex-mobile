import { suggestionPill, toChat } from './addToChat';

const { describe, expect, test } = require('bun:test') as {
  describe: (name: string, run: () => void) => void;
  test: (name: string, run: () => void) => void;
  expect: (value: unknown) => { toBe: (other: unknown) => void; toBeNull: () => void; toMatchObject: (other: object) => void };
};

describe("a suggestion's Add to Chat", () => {
  test('its pill names it by its title and carries its number', () => {
    expect(suggestionPill('S3', 'The [shop]  sign is wrong')).toBe('[The shop sign is wrong](regarding:S3) ');
    expect(suggestionPill('Q3', 'A question')).toBeNull();
  });

  test("the full Inbox's id for it gives the same pill", () => {
    expect(suggestionPill('status-note:S3', 'One')).toBe('[One](regarding:S3) ');
    expect(suggestionPill('status-note:S3', '')).toBe('[S3](regarding:S3) ');
    expect(suggestionPill('status-page:S3', 'A page')).toBeNull();
  });

  test('a core without it gets the pill from its own command, by the real title', () => {
    const reply = { name: '•••', realName: 'One', send: { type: 'inboxStatuses', op: 'answer', id: 'S1', answer: 'reply' } };
    expect(toChat(reply)).toMatchObject({ pill: '[One](regarding:S1) ', toChat: true });
  });

  test("the core's own pill stays", () => {
    expect(toChat({ name: 'One', pill: '[One](regarding:S9) ' })).toMatchObject({ pill: '[One](regarding:S9) ', toChat: true });
  });
});
