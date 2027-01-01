/**
 * The measures and shades of the light that runs through a running call's words (`RunningText.tsx`), after desktop
 * `shimmer_text`: a band half of which is a quarter of the words wide, brightest in its middle, starting and ending off
 * them, once every 1.4 seconds.
 */

/** One sweep (desktop `SHIMMER`). */
export const SWEEP_MS = 1400;
/** How many shades the band is made of: odd, so one of them is its middle. */
export const SLICES = 11;
/** The least half of the band, about four letters (desktop's `max(4.0)`). */
const LEAST_HALF_BAND = 28;

/** `#rgb`, `#rrggbb`, `rgb(…)` or `rgba(…)` as 0 to 255 channels and an alpha; null for anything else. */
function channels(color: string): [number, number, number, number] | null {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim());
  if (hex !== null) {
    const digits = hex[1]!.length === 3 ? [...hex[1]!].map((digit) => digit + digit).join('') : hex[1]!;
    const at = (index: number) => parseInt(digits.slice(index, index + 2), 16);
    return [at(0), at(2), at(4), 1];
  }
  const rgb = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(color.trim());
  return rgb === null ? null : [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), rgb[4] === undefined ? 1 : Number(rgb[4])];
}

/** `from` moved `amount` of the way to `toward`; opaque, as a see-through letter over another looks bolder. */
export function mixTone(from: string, toward: string, amount: number): string {
  const [a, b] = [channels(from), channels(toward)];
  if (a === null || b === null) return from;
  // Of a see-through tone only its own part stays (a theme's muted tone over its background).
  const share = 1 - a[3] * (1 - amount);
  return `rgb(${[0, 1, 2].map((index) => Math.round(a[index]! + (b[index]! - a[index]!) * share)).join(',')})`;
}

/** The words' resting shade and the band's, left to right (desktop `running_shimmer`'s `dim` and `bright`). */
export function lightTones(theme: { muted: string; background: string; foreground: string }): {
  dim: string;
  slices: readonly string[];
} {
  const dim = mixTone(theme.muted, theme.background, 0.2);
  const middle = (SLICES - 1) / 2;
  return {
    dim,
    slices: Array.from({ length: SLICES }, (_, index) =>
      mixTone(dim, theme.foreground, 1 - Math.abs(index - middle) / (middle + 1)),
    ),
  };
}

/**
 * The slices' places for words `width` wide, in whole pixels of a screen with `ratio` pixels to the point. `widest` is
 * the widest words these slices have had: when shorter words follow, the UI thread moves the row by the old offset for a
 * frame or two, and side slices that kept their width still cover the words then.
 */
export function sweepLayout(
  width: number,
  slices: number,
  ratio: number,
  widest: number = width,
): { side: number; slice: number; band: number } {
  const half = Math.max(LEAST_HALF_BAND, width * 0.25);
  const slice = Math.max(1, Math.round((half * 2 * ratio) / slices)) / ratio;
  // A side slice covers all the words while the band is off them.
  return { side: (Math.ceil(Math.max(width, widest) * ratio) + 1) / ratio, slice, band: slice * slices };
}

/** Where the row of slices stands `elapsed` ms after the call started, in whole pixels. */
export function trackOffset(elapsed: number, width: number, side: number, band: number, ratio: number): number {
  'worklet';
  const phase = (elapsed % SWEEP_MS) / SWEEP_MS;
  const bandLeft = -band + phase * (width + band);
  return Math.round((bandLeft - side) * ratio) / ratio;
}
