/**
 * Settings › Notifications › Agent finished sound and Agent needs you sound: which sound the phone plays when a
 * session finishes or needs you (the Sessions list's attention sound, and the notifications set to Sound).
 *
 * CDXC:Notifications 2026-11-29 DECISION: the phone gets the computer's separate needs you sound (Q5431). The user
 * picked, on the mockup: "own" (the phone picks its own Agent finished sound and Agent needs you sound, from the
 * computer's sound list), finished sound starts as "two-tone-1" (Two Tone 1, the computer's default, so phones that
 * update hear it instead of the earlier chime), needs you sound starts as "ping-double" (Ping Double, the computer's
 * `pingdouble`). Standard is the chime the phone played before; Same as finished plays the finished sound.
 * SEE-ALSO: packages/settings-catalog/src/data/completion_sound.rs (the computer's list; keep in lockstep),
 * modules/ghostex-native/ios/Sounds/ and modules/ghostex-native/android/src/main/res/raw/ (the bundled files,
 * `gxsound_<value with _>`), server/src/push/sounds.rs (the push's sound).
 */

/** The computer's completion sounds, in its order (`COMPLETION_SOUND_OPTIONS`). */
export const BUNDLED_SOUNDS: readonly { value: string; label: string }[] = [
  { value: 'ping', label: 'Ping' },
  { value: 'pingdouble', label: 'Ping Double' },
  { value: 'glass', label: 'Glass' },
  { value: 'glimmer', label: 'Glimmer' },
  { value: 'shamisen', label: 'Shamisen' },
  { value: 'shamisenreverb', label: 'Shamisen Reverb' },
  { value: 'arcade', label: 'Arcade' },
  { value: 'arcadeboost', label: 'Arcade Boost' },
  { value: 'confirmation-001', label: 'Confirmation 001' },
  { value: 'confirmation-002', label: 'Confirmation 002' },
  { value: 'confirmation-003', label: 'Confirmation 003' },
  { value: 'confirmation-004', label: 'Confirmation 004' },
  { value: 'notification-pop', label: 'Notification Pop' },
  { value: 'success-chime', label: 'Success Chime' },
  { value: 'high-up', label: 'High Up' },
  { value: 'high-down', label: 'High Down' },
  { value: 'low-three-tone', label: 'Low Three Tone' },
  { value: 'tone-1', label: 'Tone 1' },
  { value: 'three-tone-1', label: 'Three Tone 1' },
  { value: 'three-tone-2', label: 'Three Tone 2' },
  { value: 'two-tone-1', label: 'Two Tone 1' },
  { value: 'two-tone-2', label: 'Two Tone 2' },
  { value: 'power-up-5', label: 'Power Up 5' },
  { value: 'power-up-6', label: 'Power Up 6' },
  { value: 'power-up-8', label: 'Power Up 8' },
  { value: 'coin-collect', label: 'Coin Collect' },
  { value: 'phaser-up-5', label: 'Phaser Up 5' },
  { value: 'zap-two-tone', label: 'Zap Two Tone' },
  { value: 'voiceover-pack-male-mission-completed', label: 'Mission Completed (Male)' },
  { value: 'voiceover-pack-female-mission-completed', label: 'Mission Completed (Female)' },
  { value: 'voiceover-pack-male-you-win', label: 'You Win (Male)' },
  { value: 'voiceover-pack-female-congratulations', label: 'Congratulations (Female)' },
  { value: 'flawless-victory', label: 'Flawless Victory' },
];

/** The phone's own chime from before the sound choice (`playAlertSound('attention')`, the push's `default`). */
export const STANDARD_SOUND = 'standard';
/** Agent needs you sound only: plays the Agent finished sound. */
export const SAME_AS_FINISHED = 'same';

export const DEFAULT_FINISHED_SOUND = 'two-tone-1';
export const DEFAULT_NEEDS_YOU_SOUND = 'pingdouble';

const BUNDLED_VALUES = new Set(BUNDLED_SOUNDS.map((sound) => sound.value));

/** A stored Agent finished sound as the app may use it: Standard or a bundled sound, else the default. */
export function sanitizeFinishedSound(value: unknown): string {
  return typeof value === 'string' && (value === STANDARD_SOUND || BUNDLED_VALUES.has(value))
    ? value
    : DEFAULT_FINISHED_SOUND;
}

/** A stored Agent needs you sound as the app may use it: Same as finished, Standard or a bundled sound. */
export function sanitizeNeedsYouSound(value: unknown): string {
  return typeof value === 'string' &&
    (value === SAME_AS_FINISHED || value === STANDARD_SOUND || BUNDLED_VALUES.has(value))
    ? value
    : DEFAULT_NEEDS_YOU_SOUND;
}

/** The sound that plays: Standard or a bundled sound (Same as finished resolved). */
export function effectiveSound(
  kind: 'finished' | 'needsYou',
  settings: { finishedSound: string; needsYouSound: string },
): string {
  if (kind === 'needsYou' && settings.needsYouSound !== SAME_AS_FINISHED) return settings.needsYouSound;
  return settings.finishedSound;
}

/** The bundled file's base name (`gxsound_two_tone_1`), or null for Standard. */
export function soundFileBase(sound: string): string | null {
  return BUNDLED_VALUES.has(sound) ? `gxsound_${sound.replaceAll('-', '_')}` : null;
}

/**
 * What a notification on the iPhone carries as its sound: the bundled `.caf` file's name, or `default` (Standard).
 * The same name goes to the computer for its pushes (`sounds` in the push registration).
 */
export function notificationSoundName(sound: string): string {
  const base = soundFileBase(sound);
  return base === null ? 'default' : `${base}.caf`;
}

/** The label a sound row shows. */
export function soundLabel(sound: string): string {
  if (sound === STANDARD_SOUND) return 'Standard';
  if (sound === SAME_AS_FINISHED) return 'Same as finished';
  return BUNDLED_SOUNDS.find((entry) => entry.value === sound)?.label ?? sound;
}
