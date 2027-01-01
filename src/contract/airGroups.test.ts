declare const test: (name: string, body: () => void) => void;
declare const expect: (value: unknown) => { toEqual(expected: unknown): void };

import { airGroups } from './airGroups';
import type { AirSource } from './airList';
import { parseMobileSummary } from './mobileSummary/parseSummary';

/** A computer whose Spaces have ids of its own. */
function computer(machineId: string, names: string[]): AirSource {
  const spaces = Object.fromEntries(
    names.map((name, index) => {
      const spaceId = `${machineId}-${index}`;
      return [spaceId, { color: '#808080', icon: 'stack', memberCollectionIds: [], memberProjectIds: [], name, spaceId }];
    }),
  );
  const sidebarSpaces = { order: Object.keys(spaces), spaces };
  const summary = parseMobileSummary(JSON.stringify({ sessions: [], sidebarSpaces }));
  if (summary === null) throw new Error('no summary');
  return { connected: true, machineId, machineName: machineId, summary };
}

const keys = (sources: AirSource[]): string[] => airGroups(sources, { archived: [], projects: [] }).map((group) => group.key);

test("A Space's fold stays when another computer with the same Space comes first", () => {
  const studio = computer('studio', ['Work', 'Studio']);
  const attic = computer('attic', ['work']);
  expect(keys([studio])).toEqual(['space:work', 'space:studio']);
  expect(keys([attic, studio])).toEqual(['space:work', 'space:studio']);
});

test('Two Spaces of one name on a computer fold apart', () => {
  expect(new Set(keys([computer('studio', ['Work', 'Work'])])).size).toEqual(2);
});
