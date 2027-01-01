/** Where the effort slider's levels stand and which one a touch means (`effort_slider.rs`, `stops` and `nearest`). */

import { arr, isTrue, obj, str } from './json';

export type EffortStep = {
  value: string;
  label: string;
  /** What the core says beside the name; '' for most levels. */
  note: string;
  /** Stands a little further along than the others (Ultracode). */
  apart: boolean;
  /** Why this chat can't use it, or ''. */
  unavailable: string;
};

/** How much further a level the core sets apart stands, in steps. */
const APART = 0.4;

export function stepsOf(choices: unknown): EffortStep[] {
  return arr(choices as never)
    .map(obj)
    .filter((choice) => choice !== null)
    .map((choice) => ({
      value: str(choice, 'value'),
      label: str(choice, 'label'),
      note: [str(choice, 'badge'), str(choice, 'description'), str(choice, 'info')].filter(Boolean).join('. '),
      apart: isTrue(choice, 'setApart'),
      unavailable: str(choice, 'unavailable'),
    }));
}

/** Each level's place along the track, 0 to 1. */
export function stopsOf(steps: readonly EffortStep[]): number[] {
  let at = 0;
  const stops = steps.map((step, index) => {
    if (index > 0) at += step.apart ? 1 + APART : 1;
    return at;
  });
  return at > 0 ? stops.map((stop) => stop / at) : stops;
}

/** The level nearest to `at` (0 to 1): a usable one, or any with `every`. */
export function nearestStop(steps: readonly EffortStep[], at: number, every = false): number | null {
  let best: number | null = null;
  const stops = stopsOf(steps);
  stops.forEach((stop, index) => {
    if (!every && steps[index]?.unavailable) return;
    if (best === null || Math.abs(stop - at) < Math.abs((stops[best] ?? 0) - at)) best = index;
  });
  return best;
}

/** The next usable level up or down from `current`, or null at an end. */
export function stepFrom(steps: readonly EffortStep[], current: number, up: boolean): number | null {
  for (let index = current + (up ? 1 : -1); index >= 0 && index < steps.length; index += up ? 1 : -1) {
    if (!steps[index]?.unavailable) return index;
  }
  return null;
}

/** Which way a touch goes once it has clearly moved: 'along' the slider, or 'across' it (up or down). Null while it hardly moved. */
export function swipeAxis(dx: number, dy: number): 'along' | 'across' | null {
  if (Math.max(Math.abs(dx), Math.abs(dy)) < 8) return null;
  return Math.abs(dy) > Math.abs(dx) ? 'across' : 'along';
}
