/** Run with `bun test src/settings/permissionLevel.test.ts`: what the phone asks a computer to change for each level. */

import { matchesPreset, presetPatch } from './permissionLevel';

// The globals `bun test` gives a test file, typed here for `bunx tsc --noEmit` (the repo has no test types).
type Matchers = { toBe(expected: unknown): void; toEqual(expected: unknown): void };
declare const describe: (name: string, body: () => void) => void;
declare const test: (name: string, body: () => void) => void;
declare const expect: (value: unknown) => Matchers;

const AT = '2026-12-30T04:00:00.000Z';
const TRUST = 'trustProjectFoldersAutomatically';
const TRUST_AT = 'trustProjectFoldersConfirmedAt';

describe('folder trust, which a computer lets only a phone with its own token turn on', () => {
  test('a phone added with SSH details never asks to turn it on, or the computer refuses the whole level', () => {
    for (const level of ['ask-risky', 'skip-permissions'] as const) {
      const patch = presetPatch(level, AT, false);
      expect(patch.agentPermissionLevel).toBe(level);
      expect(TRUST in patch || TRUST_AT in patch).toBe(false);
    }
  });

  test('every phone may turn it off, without the time that computers refuse from SSH phones', () => {
    for (const own of [true, false]) {
      const patch = presetPatch('ask-everything', AT, own);
      expect(patch[TRUST]).toBe(false);
      expect(TRUST_AT in patch).toBe(false);
    }
  });

  test('a phone that scanned the code still turns it on with the level', () => {
    const patch = presetPatch('ask-risky', AT, true);
    expect([patch[TRUST], patch[TRUST_AT]]).toEqual([true, AT]);
  });

  test('the level an SSH phone set shows as that level there, and as Custom on a phone that can set the rest', () => {
    const saved = presetPatch('ask-risky', AT, false);
    expect([matchesPreset(saved, false), matchesPreset(saved, true)]).toEqual([true, false]);
    const full = presetPatch('ask-risky', AT, true);
    expect([matchesPreset(full, false), matchesPreset(full, true)]).toEqual([true, true]);
    // Another switch that differs is still Custom, and Skip permissions without folder trust too.
    expect(matchesPreset({ ...saved, agentApprovePlanExit: true }, false)).toBe(false);
    const { [TRUST]: _on, ...skip } = presetPatch('skip-permissions', AT, true);
    expect(matchesPreset(skip, false)).toBe(false);
  });
});
