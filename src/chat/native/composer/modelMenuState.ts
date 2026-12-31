/**
 * The model sheet's own view state over the core's `modelMenu`, the part desktop keeps in
 * `ModelMenuState` (`option_menu/model_menu/state.rs`) rather than in the core: which row is
 * highlighted, the reasoning level picked for a row this visit, and the Reasoning setting that
 * follows the highlighted row. Everything else the sheet draws is the document as it arrives.
 */

import { arr, isTrue, obj, str, type JsonRecord } from './json';

/** Past this many, the footer's buttons wrap onto another line (`style.rs`, `BUTTONS_PER_LINE`). */
const BUTTONS_PER_LINE = 4;

/** How many lines the footer's buttons take, and how many sit on each (`style.rs`, `button_lines`). */
export function buttonLines(buttons: number): { lines: number; perLine: number } {
  const lines = Math.ceil(buttons / BUTTONS_PER_LINE);
  return { lines, perLine: lines === 0 ? 0 : Math.ceil(buttons / lines) };
}

/** The footer buttons split into their lines. */
export function footerLines<T>(buttons: readonly T[]): T[][] {
  const perLine = Math.max(buttonLines(buttons.length).perLine, 1);
  const lines: T[][] = [];
  for (let start = 0; start < buttons.length; start += perLine) lines.push(buttons.slice(start, start + perLine));
  return lines;
}

/**
 * The level a pick of `row` carries: where the slider last left it this visit when `row`
 * offers that level, else the row's own (`effort_for`). The picked level follows the highlight to
 * every model that offers it, as on desktop.
 */
export function effortFor(row: JsonRecord, effort: string | null): string {
  if (effort !== null && arr(row.efforts).some((entry) => obj(entry)?.value === effort)) return effort;
  return str(row, 'effort');
}

/**
 * A coordinator picker's note ("You might get a degraded experience.") while `row`, at the level a
 * pick of it carries, is marked degraded by the core (gx-chat-core `mark_degraded`); '' otherwise.
 * CDXC:Coordinators 2026-11-18 SEE-ALSO: `degraded_note` in apps/desktop/src/app/native_chat/option_menu/model_menu/state.rs (the same note on the desktop) and `coordinator_model_may_degrade` in packages/gx-protocol/src/coordinator.rs (the user's #665 decision).
 */
export function degradedNoteFor(menu: JsonRecord | null, row: JsonRecord | null, effort: string | null): string {
  const note = str(menu, 'degradedNote');
  if (note.length === 0 || row === null) return '';
  const level = effortFor(row, effort);
  const entry = arr(row.efforts)
    .map(obj)
    .find((candidate) => candidate !== null && candidate.value === level);
  const degraded = entry === undefined || entry === null ? isTrue(row, 'degraded') : isTrue(entry, 'degraded');
  return degraded ? note : '';
}

/** The chat's own Reasoning setting with a level on its way to the chat marked, when it has it (`with_level`). */
function withLevel(setting: JsonRecord, level: string): JsonRecord {
  const choices = arr(setting.choices).map(obj);
  const wanted = choices.find((choice) => choice?.value === level);
  if (str(setting, 'id') !== 'effort' || !wanted) return setting;
  return {
    ...setting,
    valueLabel: str(wanted, 'label'),
    choices: choices.map((choice) => ({ ...choice, selected: choice === wanted })),
  };
}

/**
 * CDXC:SessionChat 2026-09-25 SEE-ALSO: `reasoning_for` in apps/desktop/src/app/native_chat/option_menu/model_menu/state.rs draws the same button; keep the two in step.
 * The Reasoning setting for the highlighted row, which the slider draws: its levels, with the one it
 * moved to marked.
 */
export function reasoningFor(setting: JsonRecord, row: JsonRecord | null, effort: string | null): JsonRecord {
  if (effort === null) return setting;
  if (row === null) return withLevel(setting, effort);
  const levels = arr(row.efforts);
  if (levels.length === 0) return setting;
  const selected = isTrue(row, 'selected');
  if (
    str(setting, 'id') !== 'effort' ||
    (selected && arr(setting.choices).some((choice) => isTrue(choice, 'selected') && obj(choice)?.value === effort))
  ) {
    return setting;
  }
  const { toggle: _toggle, intro: _intro, ...rest } = setting;
  const intro = str(row, 'effortIntro');
  const level = levels.find((entry) => obj(entry)?.value === effort);
  return {
    ...rest,
    disabled: false,
    ...(level !== undefined && typeof obj(level)?.label === 'string' ? { valueLabel: str(level, 'label') } : {}),
    ...(intro.length > 0 ? { intro } : {}),
    // The level's own words (badge, info, description, setApart) come along with its value and label.
    choices: levels.map((entry) => ({
      ...obj(entry),
      selected: obj(entry)?.value === effort,
      isDefault: false,
    })),
  };
}
