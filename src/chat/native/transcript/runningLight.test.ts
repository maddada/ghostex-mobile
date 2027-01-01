import { lightTones, mixTone, SLICES, SWEEP_MS, sweepLayout, trackOffset } from './runningLight';

declare const describe: (name: string, body: () => void) => void;
declare const test: (name: string, body: () => void) => void;
declare const expect: (value: unknown) => {
  toBe(expected: unknown): void;
  toBeCloseTo(expected: number, digits: number): void;
  toBeLessThanOrEqual(expected: number): void;
  toBeGreaterThanOrEqual(expected: number): void;
};

describe('the light in a running call', () => {
  test('every letter is in exactly one slice at every moment, on whole pixels', () => {
    for (const ratio of [1, 2, 2.625, 3, 3.5])
      for (const width of [9.5, 61.33, 180, 333.7]) {
        const { side, slice, band } = sweepLayout(width, SLICES, ratio);
        const edges = [0, side, ...Array.from({ length: SLICES }, (_, at) => side + (at + 1) * slice), side * 2 + band];
        for (const edge of edges) expect(edge * ratio).toBeCloseTo(Math.round(edge * ratio), 6);
        for (let elapsed = 0; elapsed <= SWEEP_MS; elapsed += 7) {
          const at = trackOffset(elapsed, width, side, band, ratio);
          expect(at * ratio).toBeCloseTo(Math.round(at * ratio), 6);
          expect(at).toBeLessThanOrEqual(0);
          expect(at + side * 2 + band).toBeGreaterThanOrEqual(width);
        }
      }
  });

  test('words that change are covered while the row still stands where the old ones put it', () => {
    const ratio = 2.625;
    for (const before of [40, 80, 300])
      for (const after of [40, 80, 300]) {
        const old = sweepLayout(before, SLICES, ratio);
        const now = sweepLayout(after, SLICES, ratio, Math.max(before, after));
        for (let elapsed = 0; elapsed <= SWEEP_MS; elapsed += 7) {
          const at = trackOffset(elapsed, before, old.side, old.band, ratio);
          expect(at).toBeLessThanOrEqual(0);
          expect(at + now.side * 2 + now.band).toBeGreaterThanOrEqual(after);
        }
      }
  });

  test('a sweep starts and ends with the band off the words', () => {
    const { side, band } = sweepLayout(200, SLICES, 3);
    expect(trackOffset(0, 200, side, band, 3) + side + band).toBeCloseTo(0, 0);
    expect(trackOffset(SWEEP_MS - 0.001, 200, side, band, 3) + side).toBeCloseTo(200, 0);
  });

  test('the middle has the text colour, the edges are close to the resting shade', () => {
    const { dim, slices } = lightTones({ muted: '#9e9e9e', background: '#131313', foreground: '#fcfcfc' });
    expect(dim).toBe('rgb(130,130,130)');
    expect(slices[(SLICES - 1) / 2]).toBe('rgb(252,252,252)');
    expect(slices[0]).toBe(slices[SLICES - 1]!);
  });

  test('a see-through or unreadable tone', () => {
    expect(mixTone('rgba(255,255,255,0.5)', '#000', 0)).toBe('rgb(128,128,128)');
    expect(mixTone('tomato', '#000000', 0.5)).toBe('tomato');
  });
});
