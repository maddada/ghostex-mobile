/**
 * One Inbox item on the card above the Sessions screen's bottom bar (`TriageDock.tsx`): its project and chat, what it
 * says and the answers its computer offers for it, which wait out their Undo there (`inbox/store.ts`). Its head opens
 * the item in its chat; its ✕ dismisses it on every device.
 *
 * A tap answers the item that stood on the card when the finger came down (`AnswerButton`), and only once it has stood
 * in front for a moment (`ANSWER_ARM_MS`), so a card that slides in under the finger takes none.
 */

import * as Clipboard from 'expo-clipboard';
import { coreText } from '../../i18n/coreText';
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { Pressable, StyleSheet, Text, View, type TextInstance } from 'react-native';

import { useWasmMaskedTexts } from '../../broadcast/wasmMask';
import { ApprovalCommandBox } from '../../chat/native/cards/ApprovalText';
import { Glyph } from '../../chat/native/cards/icons';
import { ageLabel } from '../../chat/native/cards/questionAge';
import { ChevronRightGlyph } from '../../components/sessions/icons';
import { useSidebarInk } from '../../components/sessions/rows';
import { InboxCopy, TriageCopy } from '../../copy';
import type { InboxAnswer, InboxItem, InboxProject } from '../../inbox/list';
import { removeAnswers } from '../../inbox/clearAll';
import { inboxMark } from '../../inbox/mark';
import { menuAnswer } from '../../inbox/menu';
import { openInboxChat, openInboxItem } from '../../inbox/open';
import { answerInboxItem } from '../../inbox/store';
import { machineNameById } from '../../machines/store';
import { SidebarPalette } from '../../theme/palette';
import { readableSecondaryText } from '../../theme/sidebarAppearance';
import { ANSWER_ARM_MS, CardBody, CardButton, type CardShellProps } from './TriageCard';
import type { TriageTarget } from './useTriageData';
import { withTitle, type StageTitle } from './stagedPage';
import type { OpenedPage } from './WaitingPage';
import { attachSessionKey } from '../../terminal/sessions';
import { useMachinesStore } from '../../machines/store';

/** This many short answers stand side by side; more, or longer ones, stand under each other. */
const SIDE_BY_SIDE = 2;
const SHORT_LABEL = 14;

export default function InboxItemCard({
  project,
  item,
  nowMs,
  front,
  onOpenPage,
  opening,
  appearance,
  heading,
  actions,
  onAction,
  maxHeight,
  onScrolls,
  onAtTop,
  onHeadHeight,
}: CardShellProps & {
  project: InboxProject;
  item: InboxItem;
  nowMs: number;
  /** Shows the item's Live page over the screen, without its chat. */
  onOpenPage: (target: TriageTarget, page: OpenedPage, title: StageTitle | null, opened: () => void) => void;
  /** Its page was asked for and is not there yet. */
  opening: boolean;
}) {
  const titleRef = useRef<TextInstance | null>(null);
  const ink = useSidebarInk();
  const severalComputers = useMachinesStore((state) => state.machines.length > 1);
  const computer = severalComputers ? machineNameById(project.machineId) : '';
  const masked = useWasmMaskedTexts(
    useMemo(
      () => [
        project.name,
        computer,
        item.chat,
        item.title,
        item.detail,
        item.copies,
        item.refused,
        item.review?.what ?? '',
        ...Object.values(item.allows ?? {}),
        ...(item.answers ?? []).map((answer) => answer.label),
      ],
      [computer, item, project.name],
    ),
  );
  const offer = `${item.id}\n${item.offer}`;
  /** What the card asks and since when, read when a tap happens. */
  const stands = useRef({ offer: '', since: 0 });
  useLayoutEffect(() => {
    // No visible jump: it only notes when this frame's item came to the front. Folded away it takes no tap.
    stands.current = { offer: front ? offer : '', since: Date.now() };
  }, [front, offer]);
  const takes = (): boolean => stands.current.offer === offer && Date.now() - stands.current.since >= ANSWER_ARM_MS;

  const mark = inboxMark(item, ink.light);
  // An unsent answer stands whole below, so the row's words are not said twice.
  const title = item.kind === 'savedAnswer' ? coreText('Answer not sent') : masked(item.title);
  const place = [masked(item.chat), masked(computer)].filter((part) => part.length > 0).join(' · ');
  const age = item.at === null ? '' : ageLabel(nowMs, item.at);
  const answer = ({ label, command, opensChat }: InboxAnswer): void => {
    if (!takes()) return;
    // An answer that goes on in its chat opens it, so there is no Undo to wait out.
    void answerInboxItem(project, item, command, label, opensChat === true ? null : `${label}: ${title}`);
    if (opensChat === true) openInboxChat(project, item);
  };
  const { review } = item;
  // What waits in Review leaves with Approve, never with Seen (CDXC:Coordinators 2026-12-24 in InboxStatuses.tsx).
  const answers: InboxAnswer[] =
    review !== null
      ? review.approve === null
        ? []
        : [{ label: InboxCopy.approve, tone: 'primary', command: review.approve }]
      : item.finished
        ? item.read === null
          ? []
          : [{ label: InboxCopy.read, tone: 'primary', command: item.read }]
        : (item.answers ?? []);
  // An approval has no dismissal: it is answered, or it waits.
  const dismissal = item.kind === 'approval' || item.busy ? null : dismissalOf(item);
  const dismiss = (): void => {
    if (dismissal === null || !takes()) return;
    void answerInboxItem(project, item, dismissal.command(item), dismissal.label, `${dismissal.label}: ${title}`);
  };
  const openPage = (): void => {
    const machine = useMachinesStore.getState().machines.find((entry) => entry.id === project.machineId);
    if (machine === undefined || item.page === null) return;
    const { sessionId } = item;
    const target = { key: attachSessionKey(machine.id, sessionId), machine, projectId: project.projectId, sessionId };
    const { page, read } = item;
    withTitle(titleRef.current, title, { ...titleSize, color: appearance.foreground }, (stands) =>
      onOpenPage(target, page, stands, () => {
        // Opening finished work reads it, as in its chat; what waits in Review stays until Approve.
        if (review === null && item.finished && read !== null) void answerInboxItem(project, item, read, InboxCopy.read, null);
      }),
    );
  };
  const row =
    answers.length + (item.page !== null ? 1 : 0) <= SIDE_BY_SIDE &&
    answers.every(({ label }) => label.length <= SHORT_LABEL);
  // Side by side the one that goes ahead stands at the right, as on a session's card.
  const placed = row && answers[0]?.tone === 'primary' ? [...answers].reverse() : answers;
  const allows = item.allows;
  const saved = item.kind === 'savedAnswer';

  return (
    <CardBody
      label={title}
      maxHeight={maxHeight}
      onScrolls={onScrolls}
      onAtTop={onAtTop}
      front={front}
      onHeadHeight={onHeadHeight}
      head={
        <>
          {heading}
          <Pressable
            disabled={saved}
            accessibilityRole={saved ? 'text' : 'button'}
            accessibilityLabel={saved ? title : TriageCopy.open(title, age.length > 0 ? age : null)}
            accessibilityActions={actions}
            onAccessibilityAction={(event) => onAction(event.nativeEvent.actionName)}
            testID="inbox-card-open"
            onPress={() => openInboxItem(project, item)}
            style={({ pressed }) => [styles.head, pressed ? { backgroundColor: appearance.cardActive } : null]}
          >
            <Text numberOfLines={1} style={[styles.place, { color: appearance.muted }]}>
              <Text style={[styles.project, { color: appearance.foreground }]}>{masked(project.name)}</Text>
              {place.length > 0 ? `  ${place}` : ''}
            </Text>
            <Text style={[styles.age, { color: ink.time }]}>{age}</Text>
            {saved ? null : <ChevronRightGlyph size={14} color={appearance.mutedGlyph} />}
          </Pressable>
        </>
      }
    >
      <View style={styles.title}>
        <View style={styles.mark}>
          <Glyph name={mark.name} size={18} color={mark.color} />
        </View>
        <Text ref={titleRef} style={[styles.titleText, { color: appearance.foreground }]}>{title}</Text>
        {saved ? (
          <View style={styles.savedButtons}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={coreText('Copy answer')}
              testID="inbox-card-copy"
              hitSlop={{ top: 6, bottom: 12, left: 8, right: 2 }}
              onPress={() => void Clipboard.setStringAsync(item.copies)}
              style={({ pressed }) => [styles.dismiss, pressed ? { backgroundColor: appearance.cardActive } : null]}
            >
              <Glyph name="copy" size={17} color={appearance.muted} />
            </Pressable>
            {item.removable ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={InboxCopy.removeAnswer}
                testID="inbox-card-remove"
                hitSlop={{ top: 6, bottom: 12, left: 2, right: 14 }}
                onPress={() => {
                  if (takes()) removeAnswers([{ project, item }]);
                }}
                style={({ pressed }) => [styles.dismiss, pressed ? { backgroundColor: appearance.cardActive } : null]}
              >
                <Glyph name="trash" size={17} color={appearance.muted} />
              </Pressable>
            ) : null}
          </View>
        ) : null}
        {dismissal !== null ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={InboxCopy.dismissLabel(title)}
            testID="inbox-card-dismiss"
            hitSlop={{ top: 6, bottom: 12, left: 8, right: 14 }}
            onPress={dismiss}
            style={({ pressed }) => [styles.dismiss, pressed ? { backgroundColor: appearance.cardActive } : null]}
          >
            <Glyph name="x" size={18} color={appearance.muted} />
          </Pressable>
        ) : null}
      </View>
      {saved ? <Text style={[styles.detail, { color: appearance.foreground }]}>{masked(item.copies)}</Text> : null}
      {item.detail.length > 0 ? (
        <Text numberOfLines={4} style={[styles.detail, { color: appearance.muted }]}>
          {masked(item.detail)}
        </Text>
      ) : null}
      {review !== null && (review.what.length > 0 || review.pill.length > 0) ? (
        <Text style={[styles.detail, { color: appearance.foreground }]}>
          {review.what.length > 0 ? `${InboxCopy.whatToCheck}: ${masked(review.what)}` : review.pill}
        </Text>
      ) : null}
      {allows !== null ? (
        <>
          {allows.path.length > 0 ? (
            <Text style={[styles.detail, { color: appearance.muted }]}>{masked(allows.path)}</Text>
          ) : null}
          {/* Whole, with its hidden characters written out by the chat core and what was left out said under it. */}
          <ApprovalCommandBox display={null} command={masked(allows.code)} shell={false} cut={allows.more} compact />
          {allows.why.length > 0 ? (
            <Text style={[styles.detail, { color: appearance.muted }]}>{masked(allows.why)}</Text>
          ) : null}
        </>
      ) : null}
      {item.refused.length > 0 ? (
        <Text
          accessibilityRole="alert"
          style={[
            styles.detail,
            { color: readableSecondaryText(SidebarPalette.MENU_DANGER, appearance.foreground, [appearance.card]) },
          ]}
        >
          {masked(item.refused)}
        </Text>
      ) : null}
      {saved ? null : (
      <View accessibilityLabel={TriageCopy.answers} style={row ? styles.row : styles.column}>
        {item.page !== null ? (
          <CardButton
            label={opening ? TriageCopy.openingPage : TriageCopy.openPage}
            appearance={appearance}
            fill={row}
            primary={answers.length === 0 || review?.opened === false}
            onPress={openPage}
          />
        ) : null}
        {placed.map((entry, index) => (
          <CardButton
            key={index}
            label={masked(entry.label)}
            appearance={appearance}
            fill={row}
            primary={
              (entry.recommended === true || entry.tone === 'primary' || answers.length === 1) &&
              (review === null || review.opened || item.page === null)
            }
            disabled={item.busy}
            onPress={() => answer(entry)}
          />
        ))}
        {answers.length === 0 && item.page === null ? (
          <CardButton label={InboxCopy.openChat} appearance={appearance} onPress={() => openInboxItem(project, item)} />
        ) : null}
      </View>
      )}
    </CardBody>
  );
}

/**
 * What the ✕ does: the item leaves the Inbox on every device without an answer, as its menu's Dismiss does (`inbox/menu.ts`).
 * Finished work has its Seen button for that.
 */
function dismissalOf(item: InboxItem): ReturnType<typeof menuAnswer> {
  if (item.review !== null) return item.read === null ? null : menuAnswer('seen', item);
  return item.finished || item.dismiss === null ? null : menuAnswer('dismiss', item);
}

const titleSize = { fontSize: 15, lineHeight: 20, fontWeight: '500' } as const;

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 36, paddingHorizontal: 14 },
  place: { flex: 1, minWidth: 0, fontSize: 13 },
  project: { fontWeight: '600' },
  age: { fontSize: 13, fontVariant: ['tabular-nums'] },
  title: { flexDirection: 'row', gap: 9 },
  mark: { height: 20, justifyContent: 'center' },
  titleText: { flex: 1, ...titleSize },
  savedButtons: { flexDirection: 'row', gap: 10 },
  dismiss: {
    width: 32,
    height: 32,
    marginVertical: -6,
    marginRight: -7,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  detail: { fontSize: 13, lineHeight: 18 },
  row: { flexDirection: 'row', gap: 8 },
  column: { gap: 6 },
});
