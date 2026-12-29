import type { SoundLook } from '../components/sound/SoundPlayer';
import type { Appearance } from '../theme/useAppearance';

/** The sound player's colours on Media Gen's sheets. */
export function mediaSoundLook(appearance: Appearance): SoundLook {
  return {
    fill: appearance.neutralFill,
    border: appearance.control,
    foreground: appearance.foreground,
    muted: appearance.muted,
    accent: appearance.foreground,
    // Not `page`: that one is see-through over the artwork, and so was the Play sign.
    onAccent: appearance.background,
    error: appearance.muted,
  };
}
