// @ts-expect-error Bun runs the tests; the app has no types for it.
import { describe, expect, test } from 'bun:test';

import { withHubAccounts, buildUsageMeters } from '../usage/usageMeters';
import { addableProviders, grokLimitOf, isManagedProvider, signInJobs } from './client';

describe('Grok accounts', () => {
  test('are offered only by a computer that says it keeps them', () => {
    expect(grokLimitOf({ accounts: [] })).toBeNull();
    expect(addableProviders(grokLimitOf({ accounts: [] }))).toEqual(['claude', 'codex']);
    const limit = grokLimitOf({ grokAtLimit: 'wait', grokAtLimitChoices: ['wait'] });
    expect(limit).toEqual({ picked: 'wait', choices: ['wait'] });
    expect(addableProviders(limit)).toEqual(['claude', 'codex', 'grok']);
  });

  test('a choice this phone does not know is left out, and one no longer offered is a wait', () => {
    expect(grokLimitOf({ grokAtLimit: 'later', grokAtLimitChoices: ['wait', 'ask', 'later'] })).toEqual({
      picked: 'wait',
      choices: ['wait', 'ask'],
    });
  });

  test('a sign-in keeps its own provider', () => {
    const providers = signInJobs({
      setupJobs: [{ id: '1', provider: 'grok', userCode: 'ABCD-1234' }, { id: '2', provider: 'codex' }, { id: '3' }],
    }).map((job) => job.provider);
    expect(providers).toEqual(['grok', 'codex', 'claude']);
    expect(isManagedProvider('grok')).toBe(true);
    expect(isManagedProvider('cursor')).toBe(false);
  });

  test('show in Usage, while a hub still adds only Claude and Codex', () => {
    const row = (provider: string, id: string) => ({
      id,
      provider,
      name: id,
      registered: true,
      status: 'ready',
      usage: [],
    });
    const answer = {
      accounts: [row('grok', 'grok_1')],
      cliproxyHubs: [{ label: 'Hub', accounts: [row('grok', 'hub-grok'), row('codex', 'hub-codex')] }],
    };
    expect(buildUsageMeters(withHubAccounts(answer), []).map((account) => account.id)).toEqual(['grok_1', 'hub-codex']);
  });
});
