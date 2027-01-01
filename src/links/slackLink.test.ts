import {
  EMPTY_SLACK_MEMORY,
  parseSlackLink,
  readSlackMemory,
  rememberSlackLink,
  slackAppAddress,
  type SlackMemory,
} from './slackLink';

declare const require: (name: string) => any;
const { describe, expect, test } = require('bun:test');

const MESSAGE = 'https://acme.slack.com/archives/C0123ABCD/p1700000000123456';
const CLIENT = 'https://app.slack.com/client/T0123ABCD/C0123ABCD';

function seen(...links: string[]): SlackMemory {
  return links.reduce((memory, link) => rememberSlackLink(memory, parseSlackLink(link)!), EMPTY_SLACK_MEMORY);
}

const address = (memory: SlackMemory, link: string) => slackAppAddress(memory, parseSlackLink(link)!);

describe('Slack links', () => {
  test('a message, a thread and a channel open in the app once the ID is known', () => {
    const message = 'slack://channel?team=T0123ABCD&id=C0123ABCD&message=1700000000.123456';
    expect(address(EMPTY_SLACK_MEMORY, MESSAGE)).toBeNull();
    expect(address(seen(MESSAGE, CLIENT), MESSAGE)).toBe(message);
    expect(address(seen(CLIENT, MESSAGE), `${MESSAGE}?thread_ts=1700000000.000001&cid=C0123ABCD`)).toBe(message);
    expect(address(EMPTY_SLACK_MEMORY, CLIENT)).toBe('slack://channel?team=T0123ABCD&id=C0123ABCD');
  });

  test('nothing else is a Slack link', () => {
    for (const link of [
      '',
      'http://acme.slack.com/archives/C0123ABCD',
      'slack://channel?team=T0123ABCD&id=C0123ABCD',
      'https://slack.com/archives/C0123ABCD',
      'https://acme.slack.com/',
      'https://acme.slack.com.evil.com/archives/C0123ABCD',
      'https://acmeslack.com/archives/C0123ABCD',
      'https://evil.com/acme.slack.com/archives/C0123ABCD',
      'https://a.b.slack.com/archives/C0123ABCD',
      'https://files.slack.com/archives/C0123ABCD',
      'https://acme.sl\u0430ck.com/archives/C0123ABCD',
      'https://acme.slack.com:443/archives/C0123ABCD',
      'https://me:pw@acme.slack.com/archives/C0123ABCD',
      'https://evil.com\\@acme.slack.com/archives/C0123ABCD',
      'https://acme.slack.com/archives/c0123abcd',
      'https://acme.slack.com/archives/C0123ABCD#x',
      'https://acme.slack.com/archives/C0123ABCD&x=1',
      'https://acme.slack.com/archives/C0123ABCD/p17',
      'https://acme.slack.com/archives/C0123ABCD?redirect=https://evil.com',
      'https://acme.slack.com/archives/C0123ABCD\n--flag',
      'https://app.slack.com/client/T0123ABCD',
      'https://app.slack.com/client/T0123ABCD/C0123ABCD?x=1',
    ])
      expect(parseSlackLink(link)).toBeNull();
  });

  test('two IDs for one workspace, or a shared channel, leave the link as it was', () => {
    const other = ['https://acme.slack.com/archives/C7777AAAA', 'https://app.slack.com/client/T9999ZZZZ/C7777AAAA'];
    expect(address(seen(MESSAGE, CLIENT, ...other), MESSAGE)).toBeNull();
    expect(address(seen(MESSAGE, 'https://other.slack.com/archives/C0123ABCD', CLIENT), MESSAGE)).toBeNull();
  });

  test('a broken or changed memory never reaches the address', () => {
    const memory = seen(MESSAGE, CLIENT);
    expect(readSlackMemory(JSON.stringify(memory))).toEqual(memory);
    expect(readSlackMemory('{')).toEqual(EMPTY_SLACK_MEMORY);
    expect(address(readSlackMemory('{"seen":[null],"teams":{"acme":"T1&id=x"}}'), MESSAGE)).toBeNull();
  });
});
