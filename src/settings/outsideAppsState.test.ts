/** Run with `bun test src/settings/outsideAppsState.test.ts`: a computer's connected apps as the phone reads them. */

import {
  codeOf,
  elsewhereParams,
  newApp,
  parseAskingApp,
  parseOtherComputers,
  parseOutsideApps,
} from './outsideAppsState';

// The globals `bun test` gives a test file, typed here for `bunx tsc --noEmit` (the repo has no test types).
type Matchers = { toBe(expected: unknown): void; toEqual(expected: unknown): void };
declare const describe: (name: string, body: () => void) => void;
declare const test: (name: string, body: () => void) => void;
declare const expect: (value: unknown) => Matchers;

const claude = {
  id: 'a1',
  name: 'Claude',
  kind: 'claude',
  level: 'send',
  projects: ['shop'],
  enabled: true,
  signedIn: true,
  connectedAtMs: 5,
  lastUsedAtMs: null,
};

describe('the apps a computer lets in', () => {
  test('what a newer computer adds never gives an app more on this page', () => {
    const state = parseOutsideApps({
      on: true,
      way: 'tunnel',
      apps: [claude, { ...claude, id: 'a2', level: 'everything', projects: 'some' }, null, { name: 'no id' }],
      kinds: [{ id: 'claude', name: 'Claude', handoff: { kind: 'open', link: 'javascript:alert(1)' } }],
    });
    expect(state?.apps.map((app) => [app.id, app.level, app.projects])).toEqual([
      ['a1', 'send', ['shop']],
      ['a2', 'look', []],
    ]);
    expect(state?.kinds[0].handoff?.link).toBe(null);
    expect(state?.projects).toBe(null);
  });

  test('an answer without a list of apps is no answer', () => {
    expect(parseOutsideApps(null)).toBe(null);
    expect(parseOutsideApps({ on: true })).toBe(null);
  });

  test('a host the computer says nothing about gets the warning', () => {
    expect(parseAskingApp({ name: 'Claude', returnHost: 'claude.ai', unusualHost: false })?.unusualHost).toBe(false);
    expect(parseAskingApp({ name: 'Claude', returnHost: 'claude.ai' })?.unusualHost).toBe(true);
  });

  test('a code is six letters or digits, however it is typed', () => {
    expect(codeOf('rtm-kxw')).toBe('RTMKXW');
    expect(codeOf(' r t m k x w 7')).toBe('RTMKXW');
    expect(codeOf('ä!')).toBe('');
  });

  test('what is picked on other computers goes back as it came', () => {
    const computers = [
      { id: 'S2', name: 'Mini', projects: ['api'] },
      { id: 'S3', name: 'Studio', projects: 'all' },
    ];
    const app = parseOutsideApps({ apps: [{ ...claude, computers }] })?.apps[0];
    expect(app?.computers.map((there) => there.name)).toEqual(['Mini', 'Studio']);
    expect(elsewhereParams(app?.elsewhere ?? {})).toEqual([
      { id: 'S2', projects: ['api'] },
      { id: 'S3', projects: 'all' },
    ]);
    expect(elsewhereParams({ S2: [] })).toEqual([]);
    // One that knows no other computers says nothing about them.
    expect(parseOutsideApps({ apps: [claude] })?.apps[0].elsewhere).toEqual({});
    expect(parseOtherComputers({ error: 'badRequest' })).toEqual([]);
  });

  test('the same app connected again counts as the new one', () => {
    const before = parseOutsideApps({ apps: [claude] })?.apps ?? [];
    expect(newApp(before, before)).toBe(null);
    const again = parseOutsideApps({ apps: [{ ...claude, connectedAtMs: 9 }] })?.apps ?? [];
    expect(newApp(before, again)?.connectedAtMs).toBe(9);
  });
});
