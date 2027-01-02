/**
 * What a needs-you work item offers, drawn once for both places the phone shows it (the dock on the
 * chat box, `WorkCards.tsx`, and the Work sheet's opened cards, `CoordinatorBoard.tsx`): its answers
 * as the dock's filled buttons, the recommended one starred, Reply after them (after a thin divider
 * on an opened row), and one menu of what every item repeats: Show in chat, Dismiss, Snooze with its
 * lengths, Copy reference and Reference in chat. Port of desktop `native_chat/work_actions.rs` and the dock row's ⋯ menu
 * (`work_cards.rs` `row_menu`); the rows' words and commands are the chat core's
 * (gx-chat-core `extras/work_cards/dock.rs` `dock` and `panel_actions`).
 *
 * CDXC:Coordinators 2026-11-11 DECISION:
 * User, of the desktop's opened row: "C. Answers and one menu" (only the answers stay buttons; Show
 * in chat, Dismiss, Snooze and Mention are one ⋯ menu), Reply after a divider, and "i dont like the
 * choices wrapping, please make them never wrap… should just show a dropdown". Then, of the phone:
 * "please please make sure we make the work items work the same way as it does on desktop". The
 * phone has no hover, so its ⋯ always shows, and its menu is a sheet on the dock and a list in place
 * on the Work sheet (iOS shows no sheet over a sheet); the answers that do not fit one line fold
 * into "Choose an answer", which opens them one per line under it.
 */

import { pageRow, usePageRows, type PageRowLocal } from './pageRowMenu';
import { plural } from '../../../plural';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { create } from 'zustand';
import * as Clipboard from 'expo-clipboard';
import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import { ratingWords } from '../../../inbox/rating';
import { SidebarPalette } from '../../../theme/palette';
import { runSnoozeChoice } from '../../../components/common/dialog/pickSnoozeEnd';
import { useSheetMount } from '../../../components/common/useSheetMount';
import { ANSWER_TOUCH, useAnswerGuard, type AnswerGuard } from './AnswerGuard';
import { coreText } from '../../../i18n/coreText';
import { ActionRow, MoreActions, type RowAction } from './ActionRow';
import { AgentMark } from './agentMark';
import { Glyph, type GlyphName } from './icons';
import { arr, isTrue, obj, realStr, str, type JsonRecord } from './json';
import { Sheet } from '../composer/Sheet';
import { RecommendedStar, spokenAnswer } from './askCard';
import { PROSE_SIZE, themedStyles, useTranscriptTheme } from '../transcript/theme';
import { useChatInView, useTranscriptFlags } from '../transcript/context';
import { IN_CHAT_BOX, inBoxChoice } from '../transcript/inChatBox';
import {
  openQuestionReply,
  useDropWaitingReply,
  useQuestionReplyOwner,
  type ReplyOwner,
} from '../transcript/QuestionReply';
import { Markdown } from '../transcript/markdown/Markdown';
import { messageCommands } from '../transcript/markdown/runCommands';
import { replyDraftRow, SESSION_REPLY_ROW, useReplyDraft, type ReplyDraftScope } from './replyDrafts';

/** Every button's touch area: 8 above and below a 28-point button make Apple's 44. */
export const WORK_BUTTON_SLOP = { top: 8, bottom: 8, left: 3, right: 3 };

/** The button the answers fold into when they do not fit one line (desktop `CHOOSE_ANSWER`). */
/*
 * CDXC:Coordinators 2026-11-15 DECISION:
 * User, of an opened ask whose "Choose an answer" wrapped to two lines beside a "Repl / y": "This
 * looks broken at the bottom please say just Choices instead of choose an answer there". One short
 * word everywhere the answers fold (the dock, the Work sheet, an opened ask; desktop too).
 */
export const CHOOSE_ANSWER = 'Choices';

/**
 * A button's width, roughly as `WorkButton` draws it on one line: its label at 14 points grown by
 * the phone's text size (`fontScale`: Android's and iOS's larger text), its sides, and an icon or
 * mark. Generous, so an estimate never lets a row cut an answer.
 */
function buttonWidth(label: string, icon: boolean, mark: boolean, fontScale: number): number {
  return label.length * 8.6 * fontScale + 24 + (icon ? 20 : 0) + (mark ? 16 : 0);
}

/** Each status's colour, the board's (`CoordinatorBoard.tsx` `GROUP_COLOR`, desktop `group_look`). */
export const STATUS_COLOR: Record<string, string> = {
  needs: SidebarPalette.ROW_QUESTION,
  blocked: SidebarPalette.ROW_APPROVAL,
  waiting: '#7fa1c4',
  moving: '#c68a06',
  finished: '#2fa865',
};

/** An item pill's sides and dot. */
const PILL_PAD = 7;
const PILL_DOT = 6;

type PillFit = 'full' | 'dots' | 'plus' | 'none';

/** The item pills' widths, each with the 6 gap after it: whole, dots only, one "+N" pill. */
function pillWidths(pills: JsonRecord[], fontScale: number): [number, number, number] {
  if (pills.length === 0) return [0, 0, 0];
  const gaps = 6 * pills.length;
  const full = pills.reduce(
    (sum, pill) => sum + PILL_PAD * 2 + PILL_DOT + 4 + str(pill, 'id').length * 7.6 * fontScale + 2,
    0,
  );
  const dots = (PILL_PAD * 2 + PILL_DOT + 2) * pills.length;
  const plus = PILL_PAD * 2 + `+${pills.length}`.length * 7.6 * fontScale + 2;
  return [full + gaps, dots + gaps, plus + 6];
}

function pillFit(widths: [number, number, number], room: number): PillFit {
  if (widths[0] <= room) return 'full';
  if (widths[1] <= room) return 'dots';
  // Past "+N" the pills step out of the line: the answers and Reply never give way to them.
  if (widths[2] <= room) return 'plus';
  return 'none';
}

/**
 * An opened row's item pills, leading its answers (gx-chat-core `item_pills`; desktop
 * `item_pill_elements`): a dot in the item's state colour (an item that waits on the answer in the
 * blocked red) and its short id. A tap opens the item in the Work sheet; a long press reads its
 * whole name and state, with Open. `dots` drops the ids, `plus` is one "+N" pill that lists them.
 *
 * CDXC:Coordinators 2026-11-12 DECISION:
 * User, of the line under an opened row's title: "has to be pills looking, and small, only show id
 * (hover to read which work item), and show dot color for each one before the id in the pill".
 */
function ItemPills({ pills, fit, dispatch }: { pills: JsonRecord[]; fit: PillFit; dispatch: (action: never) => void }) {
  const styles = useStyles();
  const P = useTranscriptTheme();
  const [reading, setReading] = useState<JsonRecord[] | null>(null);
  if (pills.length === 0) return null;
  const open = (pill: JsonRecord) => {
    const command = obj(pill.command);
    if (command !== null) dispatch(command as never);
  };
  return (
    <>
      {fit === 'none' ? null : fit === 'plus' ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={pills.map((pill) => str(pill, 'tip')).join(', ')}
          onPress={() => setReading(pills)}
          style={({ pressed }) => [styles.pill, pressed && styles.pillPressed]}
        >
          <Text style={styles.pillText}>{`+${pills.length}`}</Text>
        </Pressable>
      ) : (
        pills.map((pill, index) => (
          <Pressable
            key={`pill:${index}`}
            accessibilityRole="button"
            accessibilityLabel={str(pill, 'tip')}
            accessibilityHint="Long-press to read it"
            hitSlop={4}
            onPress={() => open(pill)}
            onLongPress={() => setReading([pill])}
            style={({ pressed }) => [styles.pill, pressed && styles.pillPressed]}
          >
            <View style={[styles.pillDot, { backgroundColor: STATUS_COLOR[str(pill, 'state')] ?? P.cardMuted }]} />
            {fit === 'full' ? <Text style={styles.pillText}>{str(pill, 'id')}</Text> : null}
          </Pressable>
        ))
      )}
      <ItemPillsSheet pills={reading} onClose={() => setReading(null)} onOpen={open} />
    </>
  );
}

function ItemPillsSheet({
  pills,
  onClose,
  onOpen,
}: {
  pills: JsonRecord[] | null;
  onClose: () => void;
  onOpen: (pill: JsonRecord) => void;
}) {
  const { mounted, done } = useSheetMount(pills !== null);
  return mounted ? <ItemPillsSheetBody pills={pills} onClose={onClose} onAfterClose={done} onOpen={onOpen} /> : null;
}

function ItemPillsSheetBody({
  pills,
  onClose,
  onAfterClose,
  onOpen,
}: {
  pills: JsonRecord[] | null;
  onClose: () => void;
  onAfterClose: () => void;
  onOpen: (pill: JsonRecord) => void;
}) {
  const styles = useStyles();
  const P = useTranscriptTheme();
  return (
    <Sheet visible={pills !== null} onClose={onClose} onAfterClose={onAfterClose} title="Work items">
      <View>
        {(pills ?? []).map((pill, index) => (
          <Pressable
            key={`read:${index}`}
            accessibilityRole="button"
            onPress={() => {
              onClose();
              onOpen(pill);
            }}
            style={({ pressed }) => [styles.menuRow, pressed && styles.menuRowPressed]}
          >
            <View style={[styles.pillDot, { backgroundColor: STATUS_COLOR[str(pill, 'state')] ?? P.cardMuted }]} />
            <Text style={[styles.menuText, { flex: 1 }]} numberOfLines={2}>
              {str(pill, 'tip')}
            </Text>
            <Glyph name="external-link" size={15} color={P.cardMuted} />
          </Pressable>
        ))}
      </View>
    </Sheet>
  );
}

/** A square icon button's side (`WorkButton` `iconOnly`): a one-line button's height. */
export const ICON_BUTTON = 30;
/** The glyph of a Needs you row's Details button for a question or form popup (desktop `DETAILS_ICON`). */
const DETAILS_GLYPH: GlyphName = 'message-question';
/** The glyph of a Needs you row's Open button for a Live page (desktop `PAGE_OPEN_ICON`). */
const PAGE_OPEN_GLYPH: GlyphName = 'external-link';

/** A Reply button's width as `WorkAnswerLine` measures it. */
function replyWidthOf(replied: string, fontScale: number): number {
  return buttonWidth(replyLabel(replied), true, false, fontScale);
}

/** A Reply's label: the words it sent, cut short so the button stays a button (desktop `reply_answer`). */
function replyLabel(replied: string): string {
  if (replied.length === 0) return 'Reply';
  return replied.length > 32 ? `${replied.slice(0, 31).trimEnd()}…` : replied;
}

/**
 * What is ticked in each pick-several ask's Choices and not sent yet, in the order the sheet shows it, by chat and
 * ask (desktop `ask_picks`): its line, its opened card and every Reply to it read the same ticks.
 */
const useAskTicks = create<Record<string, readonly string[]>>(() => ({}));
const NOTHING_TICKED: readonly string[] = [];
/** What an Undo gave back (`row.ticked`) since the last Send, by the same key. */
const ticksGivenBack = new Map<string, string>();
const tickKey = (owner: ReplyOwner | null, key: string): string =>
  JSON.stringify([owner?.machineId, owner?.projectId, owner?.sessionId, key]);

/** Opens a work item's Reply sheet in `owner`'s chat, which keeps its draft for the chat (`replyDrafts.ts`). */
export function openWorkReply(
  reply: JsonRecord,
  owner: ReplyOwner | null,
  scope: ReplyDraftScope | null,
  /** For a secret request: whether the words hold what is typed in its private field. */
  holdsTyped?: (words: string) => boolean,
): void {
  // The answers ticked in its Choices and not sent yet go with the words, wherever its Reply is opened.
  const picks = useAskTicks.getState()[tickKey(owner, str(reply, 'key'))] ?? NOTHING_TICKED;
  const name = str(reply, 'name');
  const realName = str(reply, 'realName') || name;
  // The whole question, where the core cut the name (gx-chat-core `reply_title`).
  const realTitle = str(reply, 'realTitle') || str(reply, 'title');
  const to = str(reply, 'realTo') || str(reply, 'to');
  const pill =
    typeof reply.realPill === 'string' ? reply.realPill : typeof reply.pill === 'string' ? reply.pill : undefined;
  openQuestionReply(
    {
      form: typeof reply.form === 'string' ? reply.form : null,
      tag: str(reply, 'tag'),
      name,
      ...(realName.length > 0 ? { realName } : {}),
      ...(realTitle.length > 0 ? { realTitle } : {}),
      ...(typeof reply.item === 'string' ? { item: reply.item, key: str(reply, 'key') } : {}),
      ...(picks.length > 0 ? { picks } : {}),
      ...(typeof reply.questions === 'string' ? { questions: reply.questions, to } : {}),
      ...(typeof reply.page === 'string' && reply.page.length > 0 ? { page: reply.page } : {}),
      ...(obj(reply.send) !== null ? { send: obj(reply.send) ?? undefined, key: str(reply, 'key') } : {}),
      ...(pill !== undefined ? { pill } : {}),
      ...(isTrue(reply, 'sendOnly') ? { sendOnly: true } : {}),
      ...(isTrue(reply, 'toChat') ? { toChat: true } : {}),
      ...(str(reply, 'sendLabel').length > 0 ? { sendLabel: str(reply, 'sendLabel'), hint: str(reply, 'hint') } : {}),
      ...(str(reply, 'words').length > 0 ? { words: str(reply, 'words') } : {}),
      ...(str(reply, 'refuseKeys').length > 0 ? { refuseKeys: str(reply, 'refuseKeys'), holdsTyped } : {}),
      ...(str(reply, 'undoable').length > 0 ? { undoable: str(reply, 'undoable') } : {}),
      scope,
      arrow: true,
    },
    owner,
  );
}

/**
 * Whether a row's `dismissLabel` marks something that asks nothing as seen (Seen on a page, All seen
 * on a group of pages), as against Dismiss: it takes the check (desktop native_chat/work_actions.rs
 * `is_clear_label`).
 */
export function isClearLabel(label: string): boolean {
  return label === 'Seen' || label === 'All seen';
}

/**
 * An opened row's (and an opened Work sheet card's) space between its title with its work item
 * line, its description and its answers: the question card's (desktop question.rs, 12 from the
 * head to the text and from the text to the options; `OPENED_ROW_GAP` in work_cards.rs).
 *
 * CDXC:Coordinators 2026-11-12 DECISION:
 * User, of an opened row: "please add space between the title/description/choice buttons they're
 * too close together now".
 */
export const OPENED_ROW_GAP = 12;

/**
 * The part of an opened work row or card under its title line: it takes a tap itself, so a tap
 * there never shuts the row or card around it (only its title line does), while the links, chips
 * and buttons inside keep their own taps.
 *
 * CDXC:Coordinators 2026-11-12 DECISION:
 * User, of an opened row whose command he could not copy: "let's make collapsing require clicking
 * on the header of the card not the inner part please".
 */
export function TextArea({ style, children }: { style?: StyleProp<ViewStyle>; children: ReactNode }) {
  return (
    <View style={style} onStartShouldSetResponder={() => true}>
      {children}
    </View>
  );
}

/** A Markdown text as words to copy: a link becomes its label. */
export function plainWords(markdown: string): string {
  return markdown.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
}

/**
 * A work ask's description in an opened row or card. A long press opens Copy text and, for a
 * command in it (an inline span the core marked, gx-chat-core `native_markdown::ask_markdown`),
 * what a reply's command offers in the transcript's long-press menu: Copy command and Paste in
 * terminal, or Run in terminal for a command block (`MessageActions.tsx`).
 */
export function WorkDescription({
  text,
  realText,
  color,
  title,
  dispatch,
}: {
  text: string;
  /** Real-text twin (e.g. `realBody` / `realDetailsBody`) while Broadcast mode masks `text`; never drawn. */
  realText?: string;
  color: string;
  title: string;
  dispatch: (action: never) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Pressable accessibilityHint="Long-press to copy" delayLongPress={350} onLongPress={() => setOpen(true)}>
        <Markdown text={text} realText={realText} color={color} breaks wrapCode selectable={false} />
      </Pressable>
      <WorkDescriptionSheet
        open={open}
        text={text}
        realText={realText}
        title={title}
        dispatch={dispatch}
        onClose={() => setOpen(false)}
      />
    </>
  );
}

function WorkDescriptionSheet({
  open,
  text,
  realText,
  title,
  dispatch,
  onClose,
}: {
  open: boolean;
  text: string;
  realText?: string;
  title: string;
  dispatch: (action: never) => void;
  onClose: () => void;
}) {
  const { mounted, done } = useSheetMount(open);
  return mounted ? (
    <WorkDescriptionSheetBody
      open={open}
      text={text}
      realText={realText}
      title={title}
      dispatch={dispatch}
      onClose={onClose}
      onAfterClose={done}
    />
  ) : null;
}

function WorkDescriptionSheetBody({
  open,
  text,
  realText,
  title,
  dispatch,
  onClose,
  onAfterClose,
}: {
  open: boolean;
  text: string;
  realText?: string;
  title: string;
  dispatch: (action: never) => void;
  onClose: () => void;
  onAfterClose: () => void;
}) {
  const styles = useStyles();
  const P = useTranscriptTheme();
  const commands = open ? messageCommands(text) : [];
  const copySource = realText !== undefined && realText.length > 0 ? realText : text;
  const items: { label: string; icon: GlyphName; run: () => void }[] = open
    ? [
        { label: 'Copy text', icon: 'copy', run: () => void Clipboard.setStringAsync(plainWords(copySource)) },
        ...commands.flatMap(({ command, label, inline }, index): { label: string; icon: GlyphName; run: () => void }[] => {
          // Show the drawn (masked) label in the menu (or its number when empty), never the real decoded command.
          const suffix = label.length > 0 ? (label.length > 32 ? `${label.slice(0, 31)}\u2026` : label) : `${index + 1}`;
          const named = commands.length > 1 ? ` ${suffix}` : '';
          if (inline) {
            return [
              { label: `Copy command${named}`, icon: 'copy', run: () => void Clipboard.setStringAsync(command) },
              {
                label: `Paste in terminal${named}`,
                icon: 'terminal-2',
                run: () => dispatch({ type: 'pasteInTerminal', command } as never),
              },
            ];
          }
          return [
            {
              label: `Run in terminal${named}`,
              icon: 'terminal-2',
              run: () => dispatch({ type: 'runInTerminal', command } as never),
            },
          ];
        }),
      ]
    : [];
  return (
    <Sheet visible={open} onClose={onClose} onAfterClose={onAfterClose} title={title}>
      <View>
        {items.map((item, index) => (
          <Pressable
            key={`${item.label}:${index}`}
            accessibilityRole="button"
            onPress={() => {
              onClose();
              item.run();
            }}
            style={({ pressed }) => [styles.menuRow, pressed && styles.menuRowPressed]}
          >
            <Glyph name={item.icon} size={15} color={P.cardMuted} />
            <Text style={styles.menuText} numberOfLines={1}>
              {item.label}
            </Text>
          </Pressable>
        ))}
      </View>
    </Sheet>
  );
}

/** An answer's short description (`--answer-detail`, the chat core's `description` on its button), "" for none. */
function answerDescription(answer: JsonRecord): string {
  return str(answer, 'description').trim();
}

/**
 * The small "i" at the right end of an answer button that has a description: a tap on it shows or
 * hides the description under the answers (the phone has no hover, and the Work sheet can show no
 * sheet over itself on iOS); it never picks the answer, which the rest of the button still does.
 *
 * CDXC:Coordinators 2026-12-12 DECISION:
 * User: "if agent wants to explain more an option it can show an i icon on the right side of that
 * button so it can put a description there which i can hover to read more". The desktop shows the
 * description in its tooltip on hover.
 * SEE-ALSO: apps/desktop/src/app/native_chat/work_actions.rs (`answer_info_icon`),
 * server/src/session_needs_you/answer_details.rs.
 */
function AnswerInfo({ label, open, onPress }: { label: string; open: boolean; onPress: () => void }) {
  const P = useTranscriptTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`About ${label}`}
      accessibilityState={{ expanded: open }}
      hitSlop={{ top: 8, bottom: 8, left: 6, right: 8 }}
      onPress={onPress}
    >
      <Glyph name="info-circle" size={14} color={open ? P.foreground : P.cardMuted} />
    </Pressable>
  );
}

/**
 * A work item's button: the tone card's neutral filled button (`ToneButton`, never the dark primary
 * fill on glass), but it grows to a second line instead of having a fixed height, so a long label
 * wraps and is never clipped.
 *
 * CDXC:Coordinators 2026-11-11 WHY:
 * User, of a docked ask on Ghostex 11.4.0 for Android whose first answer ("Release 11.4.1 once the
 * running fixes land") lost its second line to the 28-point button: "Bug with the q choices in work
 * items text cut off ... if we make choices show as dropdown like in desktop would be fixed".
 */
export function WorkButton({
  label,
  icon,
  trailing,
  disabled,
  onPress,
  accessibilityLabel,
  keep,
  iconOnly,
  hitSlop,
  hasDot,
  chosen,
}: {
  label: string;
  icon?: GlyphName;
  /** Only its icon, in a square at the buttons' height: the dock's Details and Reply (its label
   * is what a screen reader says). */
  iconOnly?: boolean;
  /** Isolated icon buttons can extend to the edges of a dedicated tap area. */
  hitSlop?: number;
  trailing?: ReactNode;
  disabled?: boolean;
  onPress: () => void;
  accessibilityLabel?: string;
  /** Hold the label's whole width: the line was measured to fit it, so it never squeezes. */
  keep?: boolean;
  /** Small top-right dot when the inline Reply button has an unsent draft. */
  hasDot?: boolean;
  /** The answer that waits in the chat box: filled, as the chosen answer under a question is. */
  chosen?: boolean;
}) {
  const styles = useStyles();
  const P = useTranscriptTheme();
  return (
    <Pressable
      {...ANSWER_TOUCH}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: disabled === true }}
      disabled={disabled === true}
      hitSlop={hitSlop ?? WORK_BUTTON_SLOP}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        keep === true && styles.kept,
        iconOnly === true && styles.iconButton,
        { backgroundColor: chosen === true ? P.foreground : pressed ? P.neutralFillPressed : P.neutralFill },
        disabled === true && styles.disabled,
      ]}
    >
      {icon !== undefined ? <Glyph name={icon} size={iconOnly === true ? 16 : 14} color={P.foreground} /> : null}
      {iconOnly === true ? null : (
        <Text
          style={[
            styles.buttonLabel,
            keep === true && styles.keptLabel,
            { color: chosen !== true ? P.foreground : P.light ? '#fafafa' : '#111113' },
          ]}
        >
          {label}
        </Text>
      )}
      {iconOnly === true ? null : trailing}
      {hasDot === true ? (
        <View pointerEvents="none" style={[styles.draftDot, { backgroundColor: P.light ? P.foreground : '#ffffff' }]} />
      ) : null}
    </Pressable>
  );
}

/**
 * An answer's words in the Choices sheet: its name, the recommended one's star right beside it, and its
 * description whole under them.
 * SEE-ALSO: apps/desktop/src/app/native_chat/answers_menu.rs (the desktop's menu and the user's words; it moves long
 * descriptions behind an "i", which this full-width sheet has no need to).
 */
function ChoiceWords({ answer }: { answer: JsonRecord }) {
  const styles = useStyles();
  const P = useTranscriptTheme();
  const description = answerDescription(answer);
  return (
    <View style={styles.choiceWords}>
      <View style={styles.choiceName}>
        <Text style={styles.choiceText}>{str(answer, 'label')}</Text>
        {isTrue(answer, 'recommended') ? <RecommendedStar color={P.foreground} /> : null}
      </View>
      {description.length > 0 ? (
        <Text style={[styles.choiceDescription, { color: P.cardMuted }]}>{description}</Text>
      ) : null}
    </View>
  );
}

/**
 * The answers of a folded ask, one a row, each whole: a long one wraps to more lines, never cut; the
 * recommended one keeps its star and the one given its check (desktop `answer_menu_rows`).
 */
function AnswerChoices({
  answers,
  disabled,
  onPick,
  onReply,
}: {
  answers: JsonRecord[];
  disabled: boolean;
  onPick: (command: JsonRecord) => void;
  /** Reply as the list's last row, when the line had no room for it beside Choose an answer. */
  onReply?: () => void;
}) {
  const styles = useStyles();
  const P = useTranscriptTheme();
  return (
    <View>
      {answers.map((answer, index) => {
        const command = obj(answer.command);
        const picked = isTrue(answer, 'picked');
        const recommended = isTrue(answer, 'recommended');
        const off = disabled || command === null || isTrue(answer, 'locked');
        return (
          <Pressable
            {...ANSWER_TOUCH}
            key={`choice:${index}`}
            accessibilityRole="button"
            accessibilityLabel={spokenAnswer(str(answer, 'label'), recommended)}
            accessibilityState={{ disabled: off && !picked, selected: picked }}
            disabled={off}
            onPress={() => (command !== null ? onPick(command) : undefined)}
            style={({ pressed }) => [
              styles.choice,
              pressed && styles.menuRowPressed,
              off && !picked && styles.disabled,
            ]}
          >
            {picked ? <Glyph name="check" size={15} color={P.foreground} /> : null}
            <ChoiceWords answer={answer} />
          </Pressable>
        );
      })}
      {onReply !== undefined ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Reply"
          disabled={disabled}
          onPress={onReply}
          style={({ pressed }) => [styles.choice, pressed && styles.menuRowPressed, disabled && styles.disabled]}
        >
          <Glyph name="arrow-back-up" size={15} color={P.foreground} />
          <Text style={styles.choiceText}>Reply</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/**
 * A folded set of answers opened in place, in the Choices box the Work sheet's opened ask draws
 * (`chooser="inline"`): one a row, each label whole, wrapping rather than cut. The notice card's
 * action menu opens its rows in it too (`NoticeCard.tsx`).
 */
export function InlineChoices({
  answers,
  disabled,
  onPick,
}: {
  answers: JsonRecord[];
  disabled: boolean;
  onPick: (command: JsonRecord) => void;
}) {
  const styles = useStyles();
  return (
    <View style={styles.choicesBox}>
      <AnswerChoices answers={answers} disabled={disabled} onPick={onPick} />
    </View>
  );
}

/**
 * A pick-several ask's answers (`item ask --multiple`), one a row with a box each, the recommended
 * ones starred, and Send at the foot with how many are ticked ("Send 2"). A row only ticks; nothing
 * is sent until Send (desktop `pick_menu_rows`).
 *
 * CDXC:Coordinators 2026-11-25 DECISION:
 * User, picking variant C "Checkboxes in the Choices menu" (question-style-page Q4933): "has to be
 * inside choices". The card keeps its one Choices button ("Choices: 2" once some are ticked), and
 * the boxes and Send live in its sheet. No summary of the picks shows above Send.
 */
function PickChoices({
  answers,
  ticked,
  intoChat,
  disabled,
  onToggle,
  onSend,
}: {
  answers: JsonRecord[];
  /** By their real words, which are what Send sends (`realStr`). */
  ticked: readonly string[];
  /** Send puts them in the chat box (`answersGoInChat`). */
  intoChat: boolean;
  disabled: boolean;
  onToggle: (realLabel: string) => void;
  onSend: () => void;
}) {
  const styles = useStyles();
  const P = useTranscriptTheme();
  const count = answers.filter((answer) => ticked.includes(realStr(answer, 'label'))).length;
  const sendLabel = intoChat ? coreText('Put in chat') : count > 0 ? `Send ${count}` : 'Send';
  return (
    <View>
      {answers.map((answer, index) => {
        const label = str(answer, 'label');
        const on = ticked.includes(realStr(answer, 'label'));
        const recommended = isTrue(answer, 'recommended');
        return (
          <Pressable
            {...ANSWER_TOUCH}
            key={`pick:${index}`}
            accessibilityRole="checkbox"
            accessibilityLabel={spokenAnswer(label, recommended)}
            accessibilityState={{ checked: on, disabled }}
            disabled={disabled}
            onPress={() => onToggle(realStr(answer, 'label'))}
            style={({ pressed }) => [styles.choice, pressed && styles.menuRowPressed, disabled && styles.disabled]}
          >
            <View
              style={[
                styles.pickBox,
                { borderColor: on ? P.foreground : P.ink(0.45) },
                on && { backgroundColor: P.foreground },
              ]}
            >
              {on ? <Glyph name="check" size={13} color={P.background} /> : null}
            </View>
            <ChoiceWords answer={answer} />
          </Pressable>
        );
      })}
      <View style={[styles.pickFoot, { borderTopColor: P.ink(0.1) }]}>
        <Pressable
          {...ANSWER_TOUCH}
          accessibilityRole="button"
          accessibilityLabel={sendLabel}
          accessibilityState={{ disabled: disabled || count === 0 }}
          disabled={disabled || count === 0}
          hitSlop={WORK_BUTTON_SLOP}
          onPress={onSend}
          style={({ pressed }) => [
            styles.pickSend,
            { backgroundColor: P.foreground },
            pressed && { opacity: 0.85 },
            (disabled || count === 0) && styles.disabled,
          ]}
        >
          <Text style={[styles.pickSendText, { color: P.background }]}>{sendLabel}</Text>
        </Pressable>
      </View>
    </View>
  );
}

/**
 * What tells the question on a card from the next one on it (`useAnswerGuard`): the card's key and the question's tag,
 * or its words when it has none, as all of a work item's questions without a tag share one key.
 */
export function askIdentity(key: string, title: string, answers: JsonRecord[]): string {
  const command = answers.map((answer) => obj(answer.command)).find((one) => one !== null) ?? null;
  const tag = str(command, 'ask');
  const words = str(command, 'type') === 'coordinatorBoardAnswer' && tag.length === 0 ? title : '';
  return JSON.stringify([key, tag, words]);
}

/**
 * What a row's button can send that answers nothing (Open thread, Seen, Retry, Pick model): it goes at once. Anything
 * else among a row's answers waits (`useAnswerGuard`), so a new kind of answer is never let through by mistake. Review's
 * Merge is Seen's command with `approve`: the agent goes ahead on it, so it waits too.
 */
const ANSWER_NOTHING = ['openCoordinatorThread', 'markAllInboxRead', 'computerRetry', 'hostAction'];
export const answersNothing = (command: JsonRecord | null) =>
  ANSWER_NOTHING.includes(str(command, 'type')) && !isTrue(command, 'approve');

/** The answers folded into Choices, guarded where they stand: they wait from the moment their sheet or fold shows. */
function GuardedList(props: { card: string; words: string[]; children: (guard: AnswerGuard) => ReactNode }) {
  const guard = useAnswerGuard(props.card, props.words);
  return <>{props.children(guard)}</>;
}

/**
 * An item's answers and its Reply on one line, never wrapped: when they do not all fit the line,
 * the answers fold into "Choose an answer" (desktop `answers_dropdown`), which opens them one a
 * row, each whole: a sheet on the dock, a list in place on the Work sheet (`chooser`), as iOS shows
 * no sheet over a sheet. Once one is given, only that one stays when they do not fit. A row with no
 * answers shows what it asks for in their place: Open for a page or form (`open`), else Reply.
 * `divider`: an opened row, whose Reply stands apart after a thin line. Every button grows to more
 * lines rather than cut its words (`WorkButton`).
 */
export function WorkAnswerLine({
  card,
  answers,
  reply,
  replied,
  open,
  busy,
  divider,
  room,
  scope,
  dispatch,
  before,
  afterSheet,
  question = '',
  chooser = 'sheet',
  initialChoosing = false,
  pills = [],
  logos,
  logosWidth = 0,
  leading,
  leadingAction,
  leadingBeside = false,
  openLabel = 'Open',
  isPage = false,
  details = null,
  iconOnly = false,
  replyIconOnly = false,
  fit = false,
  givenBack,
}: {
  /** The question these answers belong to (`askIdentity`). */
  card: string;
  answers: JsonRecord[];
  reply: JsonRecord | null;
  replied: string;
  open?: JsonRecord | null;
  busy: boolean;
  divider: boolean;
  /** The line's width in points; the screen's width less `room` when negative. */
  room: number;
  scope: ReplyDraftScope | null;
  dispatch: (action: never) => void;
  /** Runs before a Reply or an answer goes (the Work sheet closes for the Reply sheet). */
  before?: (kind: 'reply' | 'answer') => void;
  /**
   * The sheet this line stands in, which closes for the Reply (`before`): it is handed the Reply's opening to run once
   * it has gone, as iOS cannot present the Reply sheet over a sheet still closing (`ChatPills.tsx` `openAfterDismiss`).
   */
  afterSheet?: (open: () => void) => void;
  /** The ask, over the answers in the Choose an answer sheet. */
  question?: string;
  chooser?: 'sheet' | 'inline';
  /** The folded answers start open (the Work sheet's closed card asked for them). */
  initialChoosing?: boolean;
  /** An opened row's item pills, before its answers (`ItemPills`). */
  pills?: JsonRecord[];
  /** An opened row's threads as their logos, after the item pills at the line's left, and their width. */
  logos?: ReactNode;
  logosWidth?: number;
  /** Quiet content anchored at the left end of the action row (such as the card's age in the Work sheet), or a
   * button before the answers that the fold counts (Autopilot's "Leave it", `AutopilotLine`). */
  leading?: ReactNode;
  /** What `leading` does when it is a button: it goes behind the three dots on a line too narrow for it. */
  leadingAction?: Pick<RowAction, 'label' | 'icon' | 'onPress' | 'opens'>;
  /** The leading content stands just before the buttons at the line's right instead (a snoozed row's "back in 2d"). */
  leadingBeside?: boolean;
  /** What a form's or page's button says: Answer while it asks something (gx-chat-core `openLabel`). */
  openLabel?: string;
  /** Whether this row opens a Live page (external-link icon) rather than a question/form popup (message-question icon). */
  isPage?: boolean;
  /** A closed row whose question has details: Details (which shows them, with the answers under
   * them) and Reply in the answers' place (gx-chat-core `details_fields`). */
  details?: (() => void) | null;
  /** The dock's closed row: Details (for anything that opens something) and Reply as icon
   * buttons; answers keep their words.
   *
   * CDXC:Coordinators 2026-11-19 DECISION: the user, of the dock rows' "Open" and "Reply": "They
   * should be just icon buttons. Same for details ... Let's just unify the icon details for all of
   * them" (desktop `dock_row_icon_action`). */
  iconOnly?: boolean;
  /** Reply alone as an icon button (the opened card; desktop dock_ask_modal.rs, user: "let's make
   * the reply button an icon button with tooltip instead of the word Reply to save space"). */
  replyIconOnly?: boolean;
  /**
   * As wide as its buttons instead of its whole line, folding against `room` alone: the line shares its row with
   * other content (Autopilot's words, `AutopilotLine`), so its own width says nothing about the room it has.
   */
  fit?: boolean;
  /** The answers an Undo took back from a pick-several ask, by their labels: ticked again (gx-chat-core `row.ticked`). */
  givenBack?: unknown;
}) {
  const styles = useStyles();
  const P = useTranscriptTheme();
  const { width, fontScale } = useWindowDimensions();
  const [choosing, setChoosing] = useState(initialChoosing);
  const words = answers.map((choice) => realStr(choice, 'label'));
  const guard = useAnswerGuard(card, words);
  const inView = useChatInView();
  // The answer that waits in the chat box, not sent yet (gx-chat-core `questions/box_answers.rs`).
  const { answersInBox, answersGoInChat } = useTranscriptFlags();
  const boxTag = answers
    .map((choice) => obj(choice.command))
    .find((command) => command !== null && str(command, 'ask').length > 0);
  const boxWords = boxTag != null ? answersInBox[str(boxTag, 'ask').toUpperCase()] : undefined;
  const inBox = boxWords === undefined ? null : inBoxChoice(words, boxWords);
  // A Reply opens in the chat this line is drawn in.
  const owner = useQuestionReplyOwner();
  // A pick-several ask's boxes ticked so far (`PickChoices`), sent together by its Send.
  const several = answers.find((choice) => isTrue(choice, 'multiple') && obj(choice.command) !== null);
  const ticksOf = tickKey(owner, several === undefined ? '' : str(obj(several.command), 'key'));
  const ticked = useAskTicks((all) => all[ticksOf]) ?? NOTHING_TICKED;
  const setTicked = useCallback((labels: readonly string[]) => useAskTicks.setState({ [ticksOf]: labels }), [ticksOf]);
  // An answer its agent took off the question since is ticked no longer: the computer would refuse it each time, and
  // it has no box to clear it.
  const offered = several === undefined ? ticked : ticked.filter((label) => words.includes(label));
  useEffect(() => {
    if (offered.length < ticked.length) setTicked(offered);
  }, [offered, setTicked, ticked]);
  const back = JSON.stringify(Array.isArray(givenBack) ? givenBack : []);
  useEffect(() => {
    // Once for each Undo: what is ticked after it stays, also when the opened card draws this line anew.
    if (back === '[]' || ticksGivenBack.get(ticksOf) === back) return;
    ticksGivenBack.set(ticksOf, back);
    setTicked(JSON.parse(back) as string[]);
  }, [back, setTicked, ticksOf]);
  // The answer whose description shows under the line, by its label (`AnswerInfo`).
  const [info, setInfo] = useState<string | null>(null);
  // The line's own width and each button's whole width, measured (`measured`), so the fold holds at
  // any width the window gets (split screen, a folded or unfolded foldable, a small phone) rather
  // than trusting the screen's width and a guess at the letters'.
  const [lineWidth, setLineWidth] = useState(0);
  const [measured, setMeasured] = useState<Record<string, number>>({});
  const measure = useCallback(
    (key: string) => (event: LayoutChangeEvent) => {
      const next = Math.ceil(event.nativeEvent.layout.width);
      setMeasured((was) => (was[key] === next ? was : { ...was, [key]: next }));
    },
    [],
  );
  const onLine = useCallback((event: LayoutChangeEvent) => {
    const next = Math.floor(event.nativeEvent.layout.width);
    setLineWidth((was) => (was === next ? was : next));
  }, []);
  const row = reply !== null ? replyDraftRow(reply as never) : null;
  /*
   * A Reply picked in the Choices sheet opens once that sheet has gone on iOS, which cannot present the Reply sheet
   * over one still closing (the Details and Work sheets' way, `afterSheet`); Android opens it at once. A sheet this
   * line stands in (`afterSheet`) takes it instead: when it goes, the Choices sheet in it has gone too. A Reply still
   * waiting when the chat goes out of sight, or changes where it goes (`useDropWaitingReply`), is dropped.
   */
  const replyAfterChoices = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (!inView) replyAfterChoices.current = null;
  }, [inView]);
  useDropWaitingReply(replyAfterChoices);
  const choicesDismissed = () => {
    const open = replyAfterChoices.current;
    replyAfterChoices.current = null;
    open?.();
  };
  const openReply = (target: JsonRecord, fromChoicesSheet = false) => {
    before?.('reply');
    const open = () => openWorkReply(target, owner, scope);
    if (afterSheet !== undefined) afterSheet(open);
    else if (fromChoicesSheet && Platform.OS === 'ios') replyAfterChoices.current = open;
    else open();
  };
  const replyDraftText = useReplyDraft(scope, row !== null ? SESSION_REPLY_ROW : null);
  const given = answers.some((answer) => isTrue(answer, 'picked'));
  const locked = given || answers.some((answer) => isTrue(answer, 'locked'));
  const lineRoom = lineWidth > 0 && !fit ? lineWidth : room > 0 ? room : width + room;
  const replyIcon = iconOnly || replyIconOnly;
  const replyButton =
    reply !== null ? (
      <WorkButton
        key="reply"
        keep={replied.length === 0}
        iconOnly={replyIcon}
        hasDot={!replyIcon && replied.length === 0 && !locked && replyDraftText.trim().length > 0}
        accessibilityLabel={replyIcon && replied.length > 0 ? `Replied: ${replied}` : undefined}
        label={replyLabel(replied)}
        icon={replied.length > 0 ? 'check' : 'arrow-back-up'}
        disabled={(busy || locked) && replied.length === 0}
        onPress={() => {
          if (replied.length > 0) return;
          openReply(reply);
        }}
      />
    ) : null;
  // Keep answer buttons visible on the folded row and put Details beside them in the same filled
  // style and size as Reply (icon button when `iconOnly` is set).
  const detailsButton =
    details != null ? (
      <WorkButton key="details" keep iconOnly={replyIcon} label="Details" icon={DETAILS_GLYPH} onPress={details} />
    ) : null;
  const detailsWidth =
    detailsButton !== null
      ? (measured.details ?? (replyIcon ? ICON_BUTTON : buttonWidth('Details', true, false, fontScale))) + 6
      : 0;
  const hasLead = pills.length > 0 || logos != null;
  const leadingWidth = leading != null ? (measured.leading ?? 30) + 6 : 0;
  const leadingNode =
    leading != null ? (
      <View
        style={[styles.leading, leadingBeside ? !hasLead && styles.pushStart : !hasLead && !fit && styles.pushEnd]}
        onLayout={measure('leading')}
      >
        {leading}
      </View>
    ) : null;
  // A fitted line's leading button ("Leave it") stands beside the answers, after the pills and logos; the quiet
  // content of a whole line (the Work sheet's age) keeps the left end.
  const leadingStart = fit || leadingBeside ? null : leadingNode;
  const leadingEnd = fit || leadingBeside ? leadingNode : null;
  const pillRoom = pillWidths(pills, fontScale);
  const leadButton: RowAction | null =
    leading != null && leadingAction !== undefined
      ? { key: 'leading', ...leadingAction, start: !fit && !leadingBeside, button: () => leading }
      : null;
  if (answers.length === 0) {
    // A form or page offers Reply after its Open (gx-chat-core `questionsReply`).
    const alone =
      (open != null
        ? (iconOnly ? ICON_BUTTON : buttonWidth(openLabel, true, false, fontScale)) +
          (replyButton !== null ? 6 + (replyIcon ? ICON_BUTTON : replyWidthOf(replied, fontScale)) : 0)
        : replyIcon
          ? ICON_BUTTON
          : replyWidthOf(replied, fontScale)) + detailsWidth;
    const openGlyph = isPage === true ? PAGE_OPEN_GLYPH : DETAILS_GLYPH;
    const openWords = iconOnly ? (isPage === true ? 'Open page' : 'Details') : openLabel;
    const actions: RowAction[] = [];
    if (leadButton !== null) actions.push(leadButton);
    if (open != null) {
      const openIt = () => dispatch(open as never);
      actions.push({
        key: 'open',
        label: openWords,
        icon: openGlyph,
        opens: true,
        onPress: openIt,
        button: (whole) => (
          <WorkButton keep={whole} iconOnly={iconOnly} label={openWords} icon={openGlyph} onPress={openIt} />
        ),
      });
    } else if (details != null) {
      actions.push({
        key: 'details',
        label: 'Details',
        icon: DETAILS_GLYPH,
        opens: true,
        onPress: details,
        button: () => detailsButton,
      });
    }
    if (reply !== null) {
      actions.push({
        key: 'reply',
        label: replyLabel(replied),
        icon: replied.length > 0 ? 'check' : 'arrow-back-up',
        disabled: (busy || locked) && replied.length === 0,
        opens: true,
        onPress: () => {
          if (replied.length === 0) openReply(reply);
        },
        button: () => replyButton,
      });
    }
    const quiet = leadButton === null ? leadingNode : null;
    const lead =
      hasLead || quiet !== null ? (
        <>
          {leadingBeside ? null : quiet}
          {hasLead ? (
            <View style={[styles.lead, styles.pushEnd]}>
              <ItemPills
                pills={pills}
                fit={pillFit(pillRoom, lineRoom - alone - logosWidth - leadingWidth)}
                dispatch={dispatch}
              />
              {logos}
            </View>
          ) : null}
          {leadingBeside ? quiet : null}
        </>
      ) : undefined;
    return actions.length > 0 || lead !== undefined ? (
      <ActionRow
        card={card}
        title={question}
        actions={actions}
        order={['open', 'details', 'reply', 'leading']}
        lead={lead}
        inSheet={afterSheet !== undefined}
        room={fit ? lineRoom : undefined}
      />
    ) : null;
  }
  const answer = (command: JsonRecord, by = guard) => {
    if (busy || locked || (!answersNothing(command) && !by.armed())) return;
    setChoosing(false);
    before?.('answer');
    dispatch(command as never);
  };
  const answerButton = (choice: JsonRecord, index: number, keep: boolean) => {
    const picked = isTrue(choice, 'picked');
    const recommended = isTrue(choice, 'recommended');
    const command = obj(choice.command);
    /*
     * CDXC:Coordinators 2026-12-08 DECISION:
     * User, of a ping whose picked answer filled its button over three lines: "show check mark icon
     * instead of the whole text of my answer inside the actual button which wraps (looks ugly)". The
     * answer picked here is a square check alone; a screen reader says its words.
     * SEE-ALSO: apps/desktop/src/app/native_chat/work_actions.rs (`picked_tooltip`).
     */
    if (picked) {
      return (
        <WorkButton
          key={`answer:${index}`}
          keep={keep}
          iconOnly
          label={str(choice, 'label')}
          icon="check"
          accessibilityLabel={`Answered: ${str(choice, 'label')}`}
          onPress={() => undefined}
        />
      );
    }
    const description = answerDescription(choice);
    const label = str(choice, 'label');
    const trailing =
      recommended || description.length > 0 ? (
        <>
          {recommended ? <RecommendedStar color={P.foreground} /> : null}
          {description.length > 0 ? (
            <AnswerInfo
              label={label}
              open={info === label}
              onPress={() => setInfo((was) => (was === label ? null : label))}
            />
          ) : null}
        </>
      ) : undefined;
    return (
      <WorkButton
        key={answersNothing(command) ? `opens:${index}` : `answer:${index}`}
        keep={keep}
        label={label}
        chosen={inBox === index}
        trailing={inBox === index ? undefined : trailing}
        accessibilityLabel={
          inBox === index
            ? `${label}, ${coreText(IN_CHAT_BOX)}`
            : recommended
              ? spokenAnswer(str(choice, 'label'), true)
              : undefined
        }
        disabled={(busy || locked) && !picked}
        onPress={() => (command !== null ? answer(command) : undefined)}
      />
    );
  };
  // A pick-several ask (`item ask --multiple`) always folds into Choices, whose sheet holds a box per
  // answer and Send; the button says how many are ticked, or were sent.
  const multiple = answers.some((choice) => isTrue(choice, 'multiple'));
  const sentPicks = answers.filter((choice) => isTrue(choice, 'picked')).length;
  const pickCount = given ? sentPicks : answers.filter((choice) => ticked.includes(realStr(choice, 'label'))).length;
  const chooseLabel = multiple && pickCount > 0 ? `${CHOOSE_ANSWER}: ${pickCount}` : CHOOSE_ANSWER;
  const togglePick = (label: string, by: AnswerGuard) => {
    if (!by.armed()) return;
    setTicked(
      answers.map((choice) => realStr(choice, 'label')).filter((one) => ticked.includes(one) !== (one === label)),
    );
  };
  const sendPicks = (by: AnswerGuard) => {
    const first = answers.find((choice) => isTrue(choice, 'multiple') && obj(choice.command) !== null);
    const command = first !== undefined ? obj(first.command) : null;
    // In the order the sheet shows them, which is how the coordinator reads them.
    const picks = answers.map((choice) => realStr(choice, 'label')).filter((label) => ticked.includes(label));
    if (command === null || picks.length === 0 || busy || locked || !by.armed()) return;
    setChoosing(false);
    before?.('answer');
    dispatch({ ...command, picks } as never);
    setTicked([]);
    ticksGivenBack.delete(ticksOf);
  };
  const answerKey = (choice: JsonRecord) =>
    `answer:${str(choice, 'label')}:${isTrue(choice, 'picked')}:${isTrue(choice, 'recommended')}`;
  const replyKey = `reply:${replyLabel(replied)}`;
  const widths = answers.map(
    (choice) =>
      measured[answerKey(choice)] ??
      (isTrue(choice, 'picked')
        ? ICON_BUTTON
        : buttonWidth(str(choice, 'label'), false, isTrue(choice, 'recommended'), fontScale) +
          (answerDescription(choice).length > 0 ? 20 : 0)),
  );
  const replyAlone =
    reply !== null ? (measured[replyKey] ?? (replyIcon ? ICON_BUTTON : replyWidthOf(replied, fontScale))) : 0;
  const replyWidth = (reply !== null ? replyAlone + 6 + (divider ? 13 : 0) : 0) + detailsWidth;
  const chooseWidth = measured.choose ?? buttonWidth(chooseLabel, true, false, fontScale);
  const answersWidth = widths.reduce((sum, value) => sum + value, 0) + 6 * Math.max(0, widths.length - 1);
  // The item pills lead: the answers fold first, then the pills drop their ids, then they are one "+N".
  const fits = answersWidth + replyWidth + pillRoom[0] + logosWidth + leadingWidth <= lineRoom;
  /*
   * CDXC:Coordinators 2026-11-15 WHY:
   * User, on an Android foldable in split screen, of a docked ask whose chips broke inside their
   * words ("Y / es", "fix / them", "Re / ply"): "The choice options in the left side are being
   * wrapped weird please show a dropdown button in this case." The fold was decided from the screen's
   * width and a letter-count guess, which split screen and a large text size both outran, and the
   * buttons shrank below their words. Now the line and every button are measured, a shown answer
   * keeps its whole width, and any two or more answers that do not fit fold into Choose an answer;
   * Reply joins the list too when the line has no room for it beside the dropdown.
   */
  const fold = multiple || (!given && !fits && answers.length > 1);
  const shown = fits || !given ? answers : answers.filter((choice) => isTrue(choice, 'picked'));
  const replyInList =
    !multiple && fold && reply !== null && replied.length === 0 && chooseWidth + replyWidth + leadingWidth > lineRoom;
  const replyFromList =
    replyInList && reply !== null
      ? () => {
          if (busy || locked) return;
          setChoosing(false);
          openReply(reply, chooser === 'sheet');
        }
      : undefined;
  const renderList = () => (
    <GuardedList card={card} words={words}>
      {(by) =>
        multiple ? (
          <PickChoices
            answers={answers.filter((choice) => isTrue(choice, 'multiple'))}
            ticked={ticked}
            intoChat={answersGoInChat}
            disabled={busy || locked}
            onToggle={(label) => togglePick(label, by)}
            onSend={() => sendPicks(by)}
          />
        ) : (
          <AnswerChoices
            answers={answers}
            disabled={busy || locked}
            onPick={(command) => answer(command, by)}
            onReply={replyFromList}
          />
        )
      }
    </GuardedList>
  );
  const used = fold
    ? chooseWidth + (replyInList ? 0 : replyWidth)
    : (fits ? answersWidth : shown.reduce((sum, choice) => sum + widths[answers.indexOf(choice)]!, 0)) + replyWidth;
  // The answers stay: a link or "Leave it" before them goes behind the three dots when even the folded ones leave it no room.
  const leadHides = leadButton !== null && (fold || given) && used + leadingWidth > lineRoom;
  return (
    <View style={fit ? styles.columnFit : styles.column} onLayout={onLine}>
      {/* Every button at its whole width, unseen, to measure the line by (`measured`). */}
      <View
        style={styles.measure}
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        {answers.map((choice, index) => (
          <View key={`m:${index}`} style={styles.measureItem} onLayout={measure(answerKey(choice))}>
            {answerButton(choice, index, true)}
          </View>
        ))}
        {replyButton !== null ? (
          <View style={styles.measureItem} onLayout={measure(replyKey)}>
            {replyButton}
          </View>
        ) : null}
        {detailsButton !== null ? (
          <View style={styles.measureItem} onLayout={measure('details')}>
            {detailsButton}
          </View>
        ) : null}
        {leadButton !== null ? (
          <View style={styles.measureItem} onLayout={measure('leading')}>
            {leading}
          </View>
        ) : null}
        <View style={styles.measureItem} onLayout={measure('choose')}>
          <WorkButton keep label={chooseLabel} icon="chevron-down" onPress={() => undefined} />
        </View>
      </View>
      <View style={styles.line}>
        {leadHides ? null : leadingStart}
        {/* The pills and logos give way (clipped, then left out) before a button ever shrinks. */}
        {hasLead ? (
          <View style={[styles.lead, styles.pushEnd]}>
            <ItemPills
              pills={pills}
              fit={pillFit(pillRoom, lineRoom - used - logosWidth - (leadHides ? ICON_BUTTON + 6 : leadingWidth))}
              dispatch={dispatch}
            />
            {logos}
          </View>
        ) : null}
        {leadHides ? null : leadingEnd}
        {fold ? (
          <WorkButton
            keep
            label={chooseLabel}
            icon={chooser === 'inline' && choosing ? 'chevron-up' : 'chevron-down'}
            accessibilityLabel={`${chooseLabel}, ${plural(answers.length, 'answer', 'answers')}`}
            disabled={busy || (multiple && given)}
            onPress={() => setChoosing((was) => !was)}
          />
        ) : (
          shown.map((choice) => answerButton(choice, answers.indexOf(choice), fits))
        )}
        {detailsButton}
        {replyButton !== null && divider && !replyInList ? <View style={styles.divider} /> : null}
        {replyInList ? null : replyButton}
        {leadHides && leadButton !== null ? (
          <MoreActions card={card} title={question} actions={[leadButton]} inSheet={afterSheet !== undefined} />
        ) : null}
      </View>
      {!fold && info !== null
        ? shown
            .filter((choice) => str(choice, 'label') === info && answerDescription(choice).length > 0)
            .map((choice) => (
              <Text key={`info:${info}`} style={[styles.answerInfo, { color: P.cardMuted }]}>
                <Text style={{ color: P.foreground }}>{info}: </Text>
                {answerDescription(choice)}
              </Text>
            ))
        : null}
      {fold && chooser === 'inline' && choosing ? <View style={styles.choicesBox}>{renderList()}</View> : null}
      {fold && chooser === 'sheet' ? (
        <WorkAnswerChoicesSheet
          visible={choosing}
          onClose={() => setChoosing(false)}
          onDismissed={choicesDismissed}
          title={CHOOSE_ANSWER}
          question={question}
          renderList={renderList}
        />
      ) : null}
    </View>
  );
}

function WorkAnswerChoicesSheet({
  visible,
  onClose,
  onDismissed,
  title,
  question,
  renderList,
}: {
  visible: boolean;
  onClose: () => void;
  onDismissed: () => void;
  title: string;
  question: string;
  renderList: () => ReactNode;
}) {
  const { mounted, done } = useSheetMount(visible);
  return mounted ? (
    <WorkAnswerChoicesSheetBody
      visible={visible}
      onClose={onClose}
      onDismissed={onDismissed}
      onAfterClose={done}
      title={title}
      question={question}
      renderList={renderList}
    />
  ) : null;
}

function WorkAnswerChoicesSheetBody({
  visible,
  onClose,
  onDismissed,
  onAfterClose,
  title,
  question,
  renderList,
}: {
  visible: boolean;
  onClose: () => void;
  onDismissed: () => void;
  onAfterClose: () => void;
  title: string;
  question: string;
  renderList: () => ReactNode;
}) {
  const styles = useStyles();
  const P = useTranscriptTheme();
  return (
    <Sheet visible={visible} onClose={onClose} onDismissed={onDismissed} onAfterClose={onAfterClose} title={title}>
      {visible ? (
        <>
          {question.length > 0 ? <Text style={[styles.choiceQuestion, { color: P.cardMuted }]}>{question}</Text> : null}
          {renderList()}
        </>
      ) : null}
    </Sheet>
  );
}

/** One row of an item's menu, or a heading over the rows after it. */
export type WorkMenuRow = {
  label: string;
  heading?: true;
  icon?: GlyphName;
  command?: JsonRecord;
  /** Target for the chat's ReplySheet (Reply… and Ask for changes…). */
  replyTarget?: JsonRecord;
  snooze?: JsonRecord[];
  /** An agent's logo in place of `icon` (Open chat). */
  agent?: string;
  /** A line between the rows. */
  separator?: true;
  /** The rows this one opens in place (More of a page's menu). */
  rows?: WorkMenuRow[];
  /** What the app itself runs (Share). */
  local?: PageRowLocal;
  /** Words a pick copies to the clipboard (Copy reference). */
  copy?: string;
  destructive?: boolean;
  disabled?: boolean;
  /** Changes only what the open card shows (For agents), or presses a card's button (`ActionRow`). */
  run?: () => void;
  checked?: boolean;
  /** A quiet line under the label saying what the pick does (the Inbox header's Clear Inbox). */
  hint?: string;
};

/** The rows a picked action draws and runs, by the row's own fields; none when it has nothing for it. */
function menuAction(action: string, label: string, row: JsonRecord): WorkMenuRow[] {
  const run = (icon: GlyphName, value: unknown): WorkMenuRow[] => {
    const command = obj(value);
    return command === null ? [] : [{ label, icon, command }];
  };
  switch (action) {
    case 'approve':
      return run('check', obj(obj(row.review)?.approve)?.command);
    case 'reply':
    case 'askForChanges': {
      const replyTarget = obj(row[action]);
      return replyTarget === null ? [] : [{ label, icon: action === 'reply' ? 'arrow-back-up' : 'edit', replyTarget }];
    }
    // Under Recent (the main repo's gx-chat-core extras/recent_menu.rs).
    case 'replyTo': {
      const replyTarget = obj(row.replyTo);
      return replyTarget === null ? [] : [{ label, icon: 'arrow-back-up', replyTarget }];
    }
    case 'changeAnswer': {
      const rows = arr(row.changeAnswer)
        .map(obj)
        .flatMap((choice): WorkMenuRow[] => {
          const command = choice === null ? null : obj(choice.command);
          return command === null ? [] : [{ label: str(choice, 'label'), command }];
        });
      return rows.length > 0 ? [{ label, icon: 'edit', rows }] : [];
    }
    // A suggestion's P0 to P3 (gx-chat-core extras/suggestion_rating.rs).
    case 'rate': {
      const rows = arr(row.rate)
        .map(obj)
        .flatMap((choice): WorkMenuRow[] => {
          const command = choice === null ? null : obj(choice.command);
          return command === null
            ? []
            : [{ label: ratingWords(command.priority) || str(choice, 'label'), command, checked: isTrue(choice ?? {}, 'checked') }];
        });
      return rows.length > 0 ? [{ label, icon: 'arrows-sort', rows, hint: ratingWords(row.priority) }] : [];
    }
    case 'openThread':
      return run('message-share', row.openThread).map((item) => ({ ...item, agent: str(obj(row.sender), 'agent') }));
    case 'copyText':
      return [{ label, icon: 'copy', copy: str(row, 'copyText') }];
    // The usual Reply sheet, whose words are why the suggestion is dismissed.
    case 'dismissWhy': {
      const replyTarget = obj(row.dismissWhy);
      return replyTarget === null ? [] : [{ label, icon: 'x', replyTarget }];
    }
    case 'markAnswered':
      return run('circle-check', row.markAnswered);
    case 'unsnooze':
      return run('alarm-off', row.unsnooze);
    case 'askLater':
    case 'snooze': {
      const snooze = arr(row[action])
        .map(obj)
        .filter((choice): choice is JsonRecord => choice !== null);
      return snooze.length > 0 ? [{ label, icon: 'moon', snooze }] : [];
    }
    case 'seen':
    case 'dismiss':
      return run(isClearLabel(label) ? 'check' : 'x', row[action]);
    case 'copyCommand': {
      // While Broadcast mode masks `command`, the real text rides beside it in `copyCommand`.
      const command = (str(row, 'copyCommand') || str(row, 'command')).trim();
      const rows: WorkMenuRow[] = [{ label, icon: 'copy', copy: command }];
      // CDXC:SessionChat 2026-11-27 DECISION: User, of a to-do's command chip that offered only Copy:
      // "when i hover on this i dont see the button i can click to put it in terminal pls fix". The
      // desktop shows Paste in terminal beside the chip on hover (`dock_command_chip`); the phone has no
      // hover, so it sits here beside Copy command, the transcript's own Paste in terminal: typed into a
      // terminal on the computer with Enter left to the user, never run (`ghostex run-in-terminal
      // --paste`). One line only, as Paste takes; a `! ` before it is for the agent.
      const pasted = command.startsWith('!') && command.slice(1).trim().length > 0 ? command.slice(1).trim() : command;
      if (pasted.length > 0 && !/[\u0000-\u001f\u007f]/.test(pasted)) {
        rows.push({
          label: 'Paste in terminal',
          icon: 'terminal-2',
          command: { type: 'pasteInTerminal', command: pasted },
        });
      }
      return rows;
    }
    case 'showInChat':
      return run('message-share', row.showInChat);
    case 'markUnread':
      return run('circle-dot', row.markUnread);
    case 'copyReference':
      return [{ label, icon: 'hash', copy: str(row, 'reference') || str(row, 'mention') }];
    default:
      return [];
  }
}

/**
 * An Inbox row's long-press menu, in every section and on its opened card: the rows and headings
 * gx-chat-core put on it (`menu`, the main repo's packages/gx-chat-core/src/extras/inbox_menu.rs,
 * which holds the user's decision), as the desktop's `row_menu` draws them. For agents shows its text on the card, so
 * only an open one has it (`forAgents`).
 */
export function workMenuRows(
  row: JsonRecord | null,
  forAgents?: { shown: boolean; toggle: () => void },
): WorkMenuRow[] {
  return rowsOf(row?.menu, row ?? {}, forAgents);
}

function rowsOf(menu: unknown, row: JsonRecord, forAgents?: { shown: boolean; toggle: () => void }): WorkMenuRow[] {
  const page = obj(row.pageMenu);
  return arr(menu)
    .map(obj)
    .filter((entry): entry is JsonRecord => entry !== null)
    .flatMap((entry): WorkMenuRow[] => {
      const [label, action] = [str(entry, 'label'), str(entry, 'action')];
      if (isTrue(entry, 'heading')) return [{ label, heading: true }];
      if (isTrue(entry, 'separator')) return [{ label: '', separator: true }];
      if (action === 'forAgents') {
        return forAgents === undefined
          ? []
          : [{ label, icon: 'robot', run: forAgents.toggle, checked: forAgents.shown }];
      }
      if (page === null) return menuAction(action, label, row);
      if (action === 'more') return [{ label, icon: 'dots', rows: rowsOf(entry.rows, row) }];
      const own = pageRow(action, page);
      return own === null ? menuAction(action, label, row) : [{ label, ...own }];
    });
}

/** The dock's actions in an opened Work card's menu, over the board's own rows (desktop `board_menu_entries`). */
export function boardActionRows(actions: JsonRecord | null): WorkMenuRow[] {
  if (actions === null) return [];
  return [
    ...menuAction('markAnswered', 'Mark answered', actions),
    ...menuAction('snooze', 'Snooze', actions),
    ...menuAction('dismiss', str(actions, 'dismissLabel') || 'Discard', actions),
    ...menuAction('showInChat', 'Show in chat', actions),
  ];
}

/** What a screen reader says for one of Snooze's rows. */
export function snoozeChoiceSpoken(choice: JsonRecord): string {
  const label = str(choice, 'label');
  if (choice.custom === true) return 'Snooze until a time you pick';
  return choice.indefinite === true ? 'Snooze until you bring it back' : `Snooze for ${label}`;
}

/** The line above Custom… in a list of Snooze's lengths. */
export function SnoozeLine() {
  const styles = useStyles();
  return <View style={styles.snoozeLine} />;
}

/**
 * An item's menu as a list: its rows, and Snooze opening its lengths in place with a back row, as
 * the desktop's dropdown opens its submenu. `onPick` runs a row's command.
 */
export function WorkMenuList({
  rows,
  onPick,
  onReplyTarget,
  onCopied,
  header,
}: {
  rows: WorkMenuRow[];
  onPick: (command: JsonRecord) => void;
  /** Opens the chat's ReplySheet for a row carrying `replyTarget` (Ask for changes…). */
  onReplyTarget?: (target: JsonRecord) => void;
  /** After a row that copies (`copy`) or changes the card (`run`) did so: the sheet closes. */
  onCopied?: () => void;
  header?: ReactNode;
}) {
  const styles = useStyles();
  const P = useTranscriptTheme();
  const [snoozing, setSnoozing] = useState<JsonRecord[] | null>(null);
  const [snoozeTitle, setSnoozeTitle] = useState('Snooze for');
  const pageRows = usePageRows();
  /** The row whose own rows show in place of the menu's (More). */
  const [inside, setInside] = useState<WorkMenuRow | null>(null);
  const shown = inside?.rows ?? rows;
  // Review's Merge waits from when the rows show, the menu open meanwhile; the other rows answer nothing.
  const guard = useAnswerGuard(JSON.stringify([snoozing !== null, inside?.label ?? '']), []);
  if (snoozing !== null) {
    return (
      <View>
        <Pressable {...ANSWER_TOUCH} accessibilityRole="button" onPress={() => setSnoozing(null)} style={styles.menuRow}>
          <Glyph name="chevron-left" size={15} color={P.cardMuted} />
          <Text style={[styles.menuText, { color: P.cardMuted }]}>{snoozeTitle}</Text>
        </Pressable>
        {snoozing.map((choice, index) =>
          choice.separator === true ? (
            <SnoozeLine key="line" />
          ) : (
            <Pressable
              {...ANSWER_TOUCH}
              key={`snooze:${index}`}
              accessibilityRole="button"
              accessibilityLabel={snoozeChoiceSpoken(choice)}
              onPress={() =>
                runSnoozeChoice<JsonRecord>(choice, (command) => {
                  setSnoozing(null);
                  onPick(command);
                })
              }
              style={({ pressed }) => [styles.menuRow, pressed && styles.menuRowPressed]}
            >
              <Glyph name="moon" size={15} color={P.cardMuted} />
              <Text style={styles.menuText}>{str(choice, 'label')}</Text>
            </Pressable>
          ),
        )}
      </View>
    );
  }
  return (
    <View>
      {inside === null ? (
        header
      ) : (
        <Pressable {...ANSWER_TOUCH} accessibilityRole="button" onPress={() => setInside(null)} style={styles.menuRow}>
          <Glyph name="chevron-left" size={15} color={P.cardMuted} />
          <Text style={[styles.menuText, { color: P.cardMuted }]}>{inside.label}</Text>
        </Pressable>
      )}
      {shown.map((row, index) => row.separator === true ? (
        <SnoozeLine key={`line:${index}`} />
      ) : row.heading === true ? (
        <Text key={`heading:${row.label}`} accessibilityRole="header" style={styles.menuHeading}>
          {row.label}
        </Text>
      ) : (
        <Pressable
          {...ANSWER_TOUCH}
          key={row.label}
          accessibilityRole="button"
          accessibilityState={{ disabled: row.disabled === true }}
          disabled={row.disabled === true}
          onPress={() => {
            if (row.snooze !== undefined) {
              setSnoozeTitle(row.label === 'Snooze' ? 'Snooze for' : row.label);
              setSnoozing(row.snooze);
            }
            else if (row.rows !== undefined) setInside(row);
            else if (row.local !== undefined) {
              pageRows.run(row.local);
              onCopied?.();
            }
            else if (row.replyTarget !== undefined) onReplyTarget?.(row.replyTarget);
            else if (row.copy !== undefined) {
              void Clipboard.setStringAsync(row.copy);
              onCopied?.();
            } else if (row.run !== undefined) {
              row.run();
              onCopied?.();
            } else if (row.command && (!isTrue(row.command, 'approve') || guard.armed())) onPick(row.command);
          }}
          style={({ pressed }) => [
            styles.menuRow,
            pressed && styles.menuRowPressed,
            row.disabled === true && styles.disabled,
          ]}
        >
          {row.agent !== undefined && row.agent.length > 0 ? (
            <AgentMark icon={row.agent} size={15} />
          ) : row.icon !== undefined ? (
            <Glyph name={row.icon} size={15} color={P.cardMuted} />
          ) : null}
          {row.hint !== undefined && row.hint.length > 0 ? (
            <View style={[styles.flex, styles.menuWords]}>
              <Text style={styles.menuText}>{row.label}</Text>
              <Text style={styles.menuHint}>{row.hint}</Text>
            </View>
          ) : (
            <Text numberOfLines={1} style={[styles.menuText, styles.flex]}>
              {row.label}
            </Text>
          )}
          {row.snooze !== undefined || row.rows !== undefined ? <Glyph name="chevron-right" size={14} color={P.cardMuted} /> : null}
          {row.checked === true ? <Glyph name="check" size={14} color={P.cardMuted} /> : null}
        </Pressable>
      ))}
    </View>
  );
}

const useStyles = themedStyles((P) => ({
  snoozeLine: {
    height: StyleSheet.hairlineWidth,
    marginVertical: 6,
    marginHorizontal: 10,
    backgroundColor: P.ink(0.14),
  },
  column: { width: '100%', minWidth: 0, gap: 6 },
  columnFit: { maxWidth: '100%', minWidth: 0, gap: 6 },
  // One line: choices, Details and Reply align to the right; leading items stay on the left.
  line: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 6, minWidth: 0 },
  leading: { flexDirection: 'row', alignItems: 'center', flexShrink: 0 },
  pushEnd: { marginRight: 'auto' },
  pushStart: { marginLeft: 'auto' },
  // An item pill (desktop `item_pill_elements`): small and round, a dot and a short id.
  pill: {
    flexShrink: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 22,
    paddingHorizontal: PILL_PAD,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: P.ink(0.1),
    backgroundColor: P.ink(0.04),
  },
  pillPressed: { backgroundColor: P.ink(0.08) },
  pillDot: { width: PILL_DOT, height: PILL_DOT, borderRadius: PILL_DOT / 2 },
  pillText: { fontSize: PROSE_SIZE, lineHeight: 18, color: P.cardMuted, fontVariant: ['tabular-nums'] },
  button: {
    minHeight: 28,
    flexShrink: 1,
    maxWidth: '100%',
    paddingHorizontal: 11,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'transparent',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  buttonLabel: { flexShrink: 1, fontSize: PROSE_SIZE, lineHeight: 20, fontWeight: '400' },
  iconButton: {
    width: ICON_BUTTON,
    height: ICON_BUTTON,
    minHeight: ICON_BUTTON,
    paddingHorizontal: 0,
    paddingVertical: 0,
    flexShrink: 0,
  },
  // A button the line was measured to hold: it keeps its words' whole width.
  kept: { flexShrink: 0 },
  /*
   * CDXC:Coordinators 2026-12-31 WHY:
   * On Android the recommended answer "Alder Bank" read "Alder" with a gap before its star. Yoga rounds a text's two edges to
   * whole pixels on their own, so at some positions the label is one pixel narrower than its words were measured, and the
   * last word wraps onto a line nobody sees. This spare room is no whole number of pixels at the usual screen densities, for
   * which Yoga rounds the label's width up, never down.
   */
  keptLabel: { flexShrink: 0, paddingEnd: 1.4 },
  // The line's item pills and logos: the part that gives way, clipped rather than pushing a button.
  lead: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1, minWidth: 0, overflow: 'hidden' },
  // Unseen and out of the flow: wide enough that every button lays out at its whole width.
  measure: { position: 'absolute', left: 0, top: 0, width: 10000, opacity: 0, alignItems: 'flex-start' },
  measureItem: { flexDirection: 'row' },
  disabled: { opacity: 0.5 },
  choicesBox: {
    borderRadius: 10,
    borderWidth: 1,
    borderColor: P.ink(0.1),
    backgroundColor: P.ink(0.04),
    paddingVertical: 2,
  },
  choice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 44,
    paddingVertical: 10,
    paddingHorizontal: 16,
  },
  choiceText: { flexShrink: 1, color: P.foreground, fontSize: PROSE_SIZE + 1, lineHeight: 21 },
  choiceWords: { flexShrink: 1, gap: 2 },
  choiceName: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  choiceDescription: { fontSize: PROSE_SIZE - 1, lineHeight: 18 },
  // An answer's description, opened from its "i" (`AnswerInfo`), under the answers.
  answerInfo: { marginTop: 6, fontSize: PROSE_SIZE, lineHeight: 19 },
  pickBox: { width: 18, height: 18, borderRadius: 4, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  pickFoot: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    borderTopWidth: 1,
    marginTop: 4,
    paddingTop: 10,
    paddingHorizontal: 16,
    paddingBottom: 4,
  },
  pickSend: { minHeight: 34, paddingHorizontal: 16, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  pickSendText: { fontSize: PROSE_SIZE + 1, fontWeight: '600' },
  choiceQuestion: { paddingHorizontal: 16, paddingBottom: 8, fontSize: PROSE_SIZE, lineHeight: 20 },
  divider: { width: 1, height: 16, marginHorizontal: 3, backgroundColor: P.ink(0.1) },
  menuRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44, paddingHorizontal: 16 },
  menuRowPressed: { backgroundColor: P.neutralFillPressed },
  menuText: { color: P.foreground, fontSize: PROSE_SIZE + 1 },
  menuHeading: {
    color: P.cardMuted,
    fontSize: PROSE_SIZE - 3,
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 2,
  },
  menuWords: { paddingVertical: 8, gap: 2 },
  menuHint: { color: P.cardMuted, fontSize: PROSE_SIZE - 1, lineHeight: PROSE_SIZE + 4 },
  flex: { flex: 1 },
  draftDot: { position: 'absolute', top: -2, right: -2, width: 6, height: 6, borderRadius: 3 },
}));
