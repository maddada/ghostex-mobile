import { lineRoom, lineTiles } from './lineRoom';

declare const describe: (name: string, body: () => void) => void;
declare const test: (name: string, body: () => void) => void;
declare const expect: (value: unknown) => { toBe(expected: unknown): void; toEqual(expected: unknown): void };

describe('the room on a tool call line', () => {
  test('phones are narrow, large text makes them tight, a tablet is wide', () => {
    expect([lineRoom(360, 1), lineRoom(402, 1), lineRoom(402, 1.4)]).toEqual(['narrow', 'narrow', 'narrow']);
    expect([lineRoom(402, 1.94), lineRoom(360, 1.5)]).toEqual(['tight', 'tight']);
    expect(lineRoom(820, 1)).toBe('wide');
    expect(lineRoom(360, 0.8)).toBe('narrow');
  });

  test('the icons and the count are always all of the tools', () => {
    for (let icons = 0; icons <= 4; icons += 1)
      for (const more of icons === 4 ? [0, 1, 9] : [0])
        for (const room of ['wide', 'narrow', 'tight'] as const)
          for (const live of [true, false]) {
            const tiles = lineTiles(icons, more, room, live);
            expect(tiles.icons + tiles.more).toBe(icons + more);
          }
  });

  test('only a running line on a narrow screen shows fewer icons', () => {
    expect(lineTiles(4, 3, 'narrow', true)).toEqual({ icons: 2, more: 5 });
    expect(lineTiles(4, 3, 'narrow', false)).toEqual({ icons: 4, more: 3 });
    expect(lineTiles(4, 3, 'wide', true)).toEqual({ icons: 4, more: 3 });
    expect(lineTiles(3, 0, 'narrow', true)).toEqual({ icons: 3, more: 0 });
  });
});
