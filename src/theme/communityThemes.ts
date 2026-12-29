/**
 * Community themes on the phone: the themes people submitted to Ghostex extensions, read from a
 * connected computer's catalog (`/api/theme` `communityList`, and `communityThumbnail` for the artwork of a
 * card on screen), turned into a patch of the phone's own theme settings, and matched against them for Applied.
 *
 * CDXC:Theming 2026-11-29 DECISION: the phone's Themes page has the desktop's library (Built-in themes and
 * Community themes as two tabs, a grid of cards with search and All / Dark / Light). The phone keeps its
 * own look, so Apply writes the theme's colours and terminal palette into the phone's settings instead of
 * asking the computer to apply it. A theme's artwork can't show on the phone (it paints only Ghostex's own
 * artworks), so a theme with one clears the phone's artwork for its appearance rather than putting its
 * colours over an unrelated picture.
 *
 * A theme fills the setup it was made for (CDXC:Theming 2026-12-03 in ./setups.ts): a light theme's
 * Colourfulness, artwork dimming and terminal background go to the Light setup's twins, and applying one never
 * changes which appearance Ghostex uses (`sidebarTheme`). The page lists only the shown setup's themes.
 * SEE-ALSO: apps/desktop/src/app/window/settings_modal/tabs/theme/library.rs (the desktop's library),
 * server/src/theme/ (`communityList`).
 */

import { chatMachineLink } from '../chat/rust/machine-link';
import type { MachineConnectionTarget } from '../machines/credentials';
import type { GhostexSettings } from '../settings/store';
import { parseComputerThemeSettings } from './computerTheme';
import { setupKey } from './setups';
import type { ThemeRolesByAppearance } from './themeRoles';

const LIST_TIMEOUT_MS = 30_000;

export type CommunityTheme = {
  readonly id: string;
  readonly version: string;
  readonly name: string;
  readonly author: string;
  readonly description: string;
  readonly credits: string | null;
  readonly dark: boolean;
  /** The tint it paints the window with. */
  readonly tint: string | null;
  readonly hasArtwork: boolean;
  /** The theme's settings as the computer's `set` takes them (`dark.<colour>` for theme colours). */
  readonly changes: Readonly<Record<string, unknown>>;
};

export type CommunityList =
  | { readonly kind: 'ready'; readonly themes: readonly CommunityTheme[] }
  | { readonly kind: 'tooOld' }
  | { readonly kind: 'failed'; readonly message: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function text(raw: Record<string, unknown>, key: string): string {
  const value = raw[key];
  return typeof value === 'string' ? value.trim() : '';
}

function parseTheme(raw: unknown): CommunityTheme | null {
  if (!isRecord(raw)) return null;
  const id = text(raw, 'id');
  const name = text(raw, 'name');
  if (id === '' || name === '') return null;
  const dark = text(raw, 'mode') !== 'light';
  const changes = isRecord(raw.changes) ? raw.changes : {};
  const tintKey = dark ? 'customSidebarTitlebarBackgroundTintColor' : 'customSidebarTitlebarLightBackgroundTintColor';
  const tint = typeof changes[tintKey] === 'string' ? (changes[tintKey] as string) : null;
  const credits = text(raw, 'credits');
  return {
    id,
    version: text(raw, 'version'),
    name,
    author: text(raw, 'author'),
    description: text(raw, 'description'),
    credits: credits === '' ? null : credits,
    dark,
    tint,
    hasArtwork: isRecord(raw.artwork),
    changes,
  };
}

/** The picture's type from its base64 start. */
function pictureType(encoded: string): string {
  if (encoded.startsWith('iVBOR')) return 'image/png';
  if (encoded.startsWith('/9j/')) return 'image/jpeg';
  return 'image/webp';
}

/** Reads the community catalog from `machine`. `refresh` asks the computer to fetch it fresh. */
export async function fetchCommunityThemes(machine: MachineConnectionTarget, refresh: boolean): Promise<CommunityList> {
  const link = chatMachineLink(machine);
  const answer = await link.rpc('theme', { op: 'communityList', refresh, pictures: false }, LIST_TIMEOUT_MS);
  if (answer.error !== null) {
    const message = answer.error.message ?? '';
    if (/unknown theme op/iu.test(message)) return { kind: 'tooOld' };
    return { kind: 'failed', message: firstSentence(message) };
  }
  const result = isRecord(answer.result) ? answer.result : {};
  const list = Array.isArray(result.themes) ? result.themes : [];
  return {
    kind: 'ready',
    themes: list.map(parseTheme).filter((theme): theme is CommunityTheme => theme !== null),
  };
}

/**
 * A small copy of one theme's artwork as a data URI, for its card. `picture: null` when the computer's Ghostex is too
 * old to make one (the card is drawn without artwork then); `failed` may work another time.
 */
export async function fetchCommunityThumbnail(
  machine: MachineConnectionTarget,
  id: string,
): Promise<{ readonly kind: 'answer'; readonly picture: string | null } | { readonly kind: 'failed' }> {
  const link = chatMachineLink(machine);
  const answer = await link.rpc('theme', { op: 'communityThumbnail', theme: id }, LIST_TIMEOUT_MS);
  if (answer.error !== null) {
    return /unknown theme op/iu.test(answer.error.message ?? '')
      ? { kind: 'answer', picture: null }
      : { kind: 'failed' };
  }
  const encoded = isRecord(answer.result) ? text(answer.result, 'bytesBase64') : '';
  return encoded === ''
    ? { kind: 'failed' }
    : { kind: 'answer', picture: `data:${pictureType(encoded)};base64,${encoded}` };
}

function firstSentence(message: string): string {
  const line =
    message
      .split('\n')
      .map((part) => part.trim())
      .find((part) => part !== '') ?? '';
  const end = line.indexOf('. ');
  return end === -1 ? line : line.slice(0, end + 1);
}

/**
 * The theme's `dark.<colour>` / `light.<colour>` keys as roles, the rest as plain settings in the keys of the setup
 * it was made for (`light`): a split setting goes to its light-mode twin. `sidebarTheme` is left out.
 */
function splitChanges(
  changes: Readonly<Record<string, unknown>>,
  light: boolean,
): {
  roles: { dark: Record<string, string>; light: Record<string, string> };
  plain: Record<string, unknown>;
} {
  const roles = { dark: {} as Record<string, string>, light: {} as Record<string, string> };
  const plain: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(changes)) {
    const dot = key.indexOf('.');
    const appearance = dot === -1 ? '' : key.slice(0, dot);
    if ((appearance === 'dark' || appearance === 'light') && typeof value === 'string') {
      roles[appearance][key.slice(dot + 1)] = value;
    } else if (key !== 'sidebarTheme') {
      plain[setupKey(key, light)] = value;
    }
  }
  return { roles, plain };
}

/** The phone's theme settings, as the computer's settings keys hold them. */
const PHONE_THEME_KEYS: readonly (keyof GhostexSettings)[] = [
  'sidebarTheme',
  'darkThemePreset',
  'lightThemePreset',
  'customSidebarTitlebarBackgroundTintColor',
  'customSidebarTitlebarLightBackgroundTintColor',
  'customSidebarTitlebarBackgroundDarknessPercent',
  'customSidebarTitlebarLightBackgroundLightnessPercent',
  'themeSidebarContrast',
  'themeSidebarContrastLight',
  'themeWorkAreaContrast',
  'themeWorkAreaContrastLight',
  'windowArt',
  'windowArtLight',
  'windowArtDim',
  'windowArtDimLight',
  'sessionChatTheme',
  'terminalColorScheme',
  'terminalBackgroundMode',
  'terminalBackgroundModeLight',
  'workspaceBackgroundColor',
  'workspaceBackgroundColorLight',
  'terminalGhosttyTheme',
  'terminalGhosttyLightTheme',
];

/**
 * The patch Apply writes: the phone's own theme settings with the theme's on top, through the same
 * sanitizing as Copy from a computer. Theme colours the theme names replace the phone's for that
 * appearance; the others stay. The theme fills its own setup, and the appearance Ghostex uses stays as it is.
 */
export function communityThemePatch(theme: CommunityTheme, settings: GhostexSettings): Partial<GhostexSettings> {
  const { roles, plain } = splitChanges(theme.changes, !theme.dark);
  const raw: Record<string, unknown> = {};
  for (const key of PHONE_THEME_KEYS) raw[key] = settings[key];
  raw.windowGlass = settings.windowLiveStyle === 'none' ? 'opaque' : 'frosted';
  raw.windowGlassSource = settings.windowLiveStyle === 'none' ? 'none' : 'live';
  raw.windowGlassLiveStyleDark = settings.windowLiveStyle;
  Object.assign(raw, plain);
  if (!theme.dark) {
    // The phone's Live background (`windowLiveStyle`) is the Dark setup's own: a light theme's glass leaves it alone.
    raw.windowGlass = settings.windowLiveStyle === 'none' ? 'opaque' : 'frosted';
    raw.windowGlassSource = settings.windowLiveStyle === 'none' ? 'none' : 'live';
    raw.windowGlassLiveStyleDark = settings.windowLiveStyle;
  }
  if (theme.hasArtwork) raw[theme.dark ? 'windowArt' : 'windowArtLight'] = 'none';
  const current: ThemeRolesByAppearance = settings.themeRoles ?? {};
  raw.themeRoles = {
    dark: { ...(current.dark ?? {}), ...roles.dark },
    light: { ...(current.light ?? {}), ...roles.light },
  };
  return parseComputerThemeSettings(raw, 'rpc').patch;
}

function sameValue(a: unknown, b: unknown): boolean {
  if (typeof a === 'number' || typeof b === 'number') {
    const x = Number(a);
    const y = Number(b);
    return Number.isFinite(x) && Number.isFinite(y) && Math.abs(x - y) < 1e-9;
  }
  if (typeof a === 'string' && typeof b === 'string') return a.trim().toLowerCase() === b.trim().toLowerCase();
  return a === b;
}

/** Whether the phone's settings show `theme` now: every colour it names, and every setting the phone has. */
export function communityThemeMatches(theme: CommunityTheme, settings: GhostexSettings): boolean {
  const { roles, plain } = splitChanges(theme.changes, !theme.dark);
  const saved = settings.themeRoles ?? {};
  let compared = 0;
  for (const appearance of ['dark', 'light'] as const) {
    for (const [role, value] of Object.entries(roles[appearance])) {
      const mine = (saved[appearance] as Record<string, string> | undefined)?.[role];
      if (mine === undefined || !sameValue(mine, value)) return false;
      compared += 1;
    }
  }
  for (const [key, value] of Object.entries(plain)) {
    if (!(PHONE_THEME_KEYS as readonly string[]).includes(key)) continue;
    if (!sameValue(settings[key as keyof GhostexSettings], value)) return false;
    compared += 1;
  }
  return compared > 0;
}
