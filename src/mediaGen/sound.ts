/**
 * Sound in Media Gen as the phone knows it: what a model offers and what a sound will cost. The computer holds the
 * same estimate against the spending limits.
 * SEE-ALSO: packages/gx-protocol/src/media_sound.rs in the main repo, the same rules for gxserver and the desktop.
 */

export type SoundType = 'voice' | 'effect' | 'music';

export const SOUND_TYPES: readonly SoundType[] = ['voice', 'effect', 'music'];

export type SoundVoice = {
  id: string;
  label: string;
  /** How it sounds, in a word or two. */
  note?: string | null;
  /** What to ask `readMediaVoiceSample` for, where the provider offers a sample. */
  sample?: string | null;
};

export type SoundFacts = {
  makes: SoundType[];
  /** The first is the usual one; empty where there is nothing to choose. */
  voices: SoundVoice[];
  /** Empty where the model hears the language from the text. */
  languages: { code: string; label: string }[];
  maxCharacters?: number | null;
  /** For effects and music. `wish`: the model may make it longer or shorter. */
  seconds?: { min: number; max: number; wish?: boolean } | null;
  /** Missing when a plan includes it. */
  price?: { unit: 'character' | 'spokenSecond' | 'second' | 'startedMinute' | 'piece'; usd: number } | null;
};

/** What the box asks for beside the text; a choice the model doesn't have counts as none. */
export type SoundWish = { sound: SoundType; voice: string | null; language: string | null; seconds: number | null };

const USUAL_SECONDS: Record<SoundType, number> = { voice: 5, effect: 5, music: 30 };
const LENGTHS = [2, 5, 10, 15, 30, 60, 90, 120, 180, 300];

export function wishedVoice(facts: SoundFacts, wish: SoundWish): SoundVoice | null {
  return facts.voices.find((voice) => voice.id === wish.voice) ?? facts.voices[0] ?? null;
}

export function wishedLanguage(facts: SoundFacts, wish: SoundWish): string | null {
  return facts.languages.find((language) => language.code === wish.language)?.code ?? null;
}

export function wishedSeconds(facts: SoundFacts, wish: SoundWish): number | null {
  const range = facts.seconds;
  if (wish.sound === 'voice' || !range) return null;
  const { seconds } = wish;
  if (seconds !== null && seconds >= range.min && seconds <= range.max) return seconds;
  return Math.min(range.max, Math.max(range.min, USUAL_SECONDS[wish.sound]));
}

/** The lengths to choose from; one when the model always makes the same. */
export function soundLengths(facts: SoundFacts): number[] {
  const range = facts.seconds;
  if (!range) return [];
  return [...new Set([...LENGTHS.filter((length) => length >= range.min && length <= range.max), range.max])];
}

/** How long a slow reader takes. Chinese, Japanese and Korean say far more per character. */
function spokenSeconds(text: string): number {
  let dense = 0;
  let plain = 0;
  for (const character of text) {
    if (/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\u{20000}-\u{3ffff}]/u.test(character)) dense += 1;
    else plain += 1;
  }
  return Math.max(1, dense / 3.5 + plain / 12);
}

/** What the sound will cost at most, or null while it can't be told: a price per character without a text. */
export function estimateSoundUsd(facts: SoundFacts, wish: SoundWish, text: string): number | null {
  const { price } = facts;
  if (!price) return 0;
  const words = text.trim();
  if (wish.sound === 'voice' && words.length === 0) return null;
  const seconds = facts.seconds?.wish === true ? facts.seconds.max : (wishedSeconds(facts, wish) ?? 0);
  switch (price.unit) {
    case 'character':
      return [...words].length * price.usd;
    case 'spokenSecond':
      return spokenSeconds(words) * price.usd;
    case 'second':
      return seconds * price.usd;
    case 'startedMinute':
      return Math.max(1, Math.ceil(seconds / 60)) * price.usd;
    case 'piece':
      return price.usd;
  }
}

/** Cents where they say enough, more digits where they don't. */
export function usdWords(usd: number): string {
  if (usd <= 0) return '$0.00';
  // Said after "about", so a smaller price is rounded up.
  if (usd < 0.001) return '$0.001';
  return `$${usd.toFixed(usd < 0.1 ? 3 : 2)}`;
}
