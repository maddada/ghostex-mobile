/**
 * The one sound that plays in the app, and what is known of the others: the phone's twin of the desktop's
 * `SoundStage` (apps/desktop/src/app/sound_player/mod.rs in the main repo). `SoundPlayer.tsx` draws a sound's row,
 * `SoundHost.tsx` plays it.
 *
 * CDXC:SessionChat 2026-12-29 DECISION:
 * User: "pls add sound support from codex please". One sound plays at a time in the whole app, nothing starts by itself, and it goes on while its row scrolls away. Nothing is read before Play is pressed.
 */

import { create } from 'zustand';

import type { FileDownload } from '../common/DownloadButton';

/** A sound as a player shows it. */
export type SoundSource = {
  /** Two players with the same key show and steer the same sound. */
  key: string;
  name: string;
  /** Known before it plays, when whoever shows it has it. */
  lengthMs?: number;
  /** The address the web player streams, asked for when Play is pressed. */
  address: () => Promise<string>;
  /** Its Download button. */
  download?: FileDownload;
};

export type SoundPhase = 'still' | 'loading' | 'playing' | 'paused';

export type CurrentSound = {
  key: string;
  /** Tells this start from an earlier one of the same sound. */
  start: number;
  phase: Exclude<SoundPhase, 'still'>;
  /** Seconds. */
  position: number;
  address: string | null;
};

type SoundStage = {
  current: CurrentSound | null;
  /** Seconds, by key, as the player learned them. */
  lengths: Readonly<Record<string, number>>;
  failures: Readonly<Record<string, 'gone' | 'unreadable'>>;
};

export const useSoundStage = create<SoundStage>(() => ({ current: null, lengths: {}, failures: {} }));

let starts = 0;

/** What the page that plays it says (`SoundHost.tsx`). */
export type SoundNews =
  | { type: 'length'; seconds: number }
  | { type: 'position'; seconds: number }
  | { type: 'playing' }
  | { type: 'ended' }
  | { type: 'failed' };

function change(start: number, next: (current: CurrentSound) => Partial<SoundStage>): void {
  useSoundStage.setState((stage) => (stage.current?.start === start ? next(stage.current) : stage));
}

export function noteSoundNews(start: number, news: SoundNews): void {
  change(start, (current) => {
    switch (news.type) {
      case 'length':
        return { lengths: { ...useSoundStage.getState().lengths, [current.key]: news.seconds } };
      case 'position':
        return { current: { ...current, position: news.seconds } };
      case 'playing':
        return current.phase === 'loading' ? { current: { ...current, phase: 'playing' } } : {};
      case 'ended':
        return { current: null };
      case 'failed':
        return { current: null, failures: { ...useSoundStage.getState().failures, [current.key]: 'unreadable' } };
    }
  });
}

function startSound(source: SoundSource, position: number): void {
  starts += 1;
  const start = starts;
  useSoundStage.setState(({ failures }) => {
    const { [source.key]: _old, ...others } = failures;
    return { failures: others, current: { key: source.key, start, phase: 'loading', position, address: null } };
  });
  source.address().then(
    (address) => change(start, (current) => ({ current: { ...current, address } })),
    () =>
      change(start, (current) => ({
        current: null,
        failures: { ...useSoundStage.getState().failures, [current.key]: 'gone' },
      })),
  );
}

/** Play, Pause or Resume, whichever the sound's button shows; a press while it is on its way takes it back. */
export function pressSound(source: SoundSource): void {
  const { current } = useSoundStage.getState();
  if (current?.key !== source.key) return startSound(source, 0);
  if (current.phase === 'loading') return useSoundStage.setState({ current: null });
  const phase = current.phase === 'playing' ? 'paused' : 'playing';
  useSoundStage.setState({ current: { ...current, phase } });
}

/** Goes to `seconds`; a sound that was not playing starts there. */
export function seekSound(source: SoundSource, seconds: number): void {
  const { current } = useSoundStage.getState();
  if (current?.key !== source.key) return startSound(source, seconds);
  useSoundStage.setState({ current: { ...current, position: seconds } });
  goTo?.(seconds);
}

let goTo: ((seconds: number) => void) | null = null;

/** The host's way to move the sound that plays. */
export function setSoundSeeker(seek: ((seconds: number) => void) | null): void {
  goTo = seek;
}
