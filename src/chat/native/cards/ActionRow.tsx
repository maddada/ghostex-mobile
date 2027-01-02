/**
 * The buttons of a card in the Inbox, on one line that never runs past the card: what does not fit goes into a menu
 * behind three dots at the end of the line. Without anything left over there are no dots. An answer to a question is
 * no button of these: answers keep their own line (`WorkAnswerLine`).
 *
 * CDXC:Inbox 2027-01-02 DECISION:
 * User, of an open suggestion on the phone whose last button was cut off at the card's edge: "Some of the button in
 * this inbox item is overflowing. Please add three dots instead of filling the row like this where stuff gets off
 * screen. I don't like this." So no card's button is cut off and no row of them scrolls sideways.
 */
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Platform, StyleSheet, View, type StyleProp, type ViewInstance, type ViewStyle } from 'react-native';

import { coreText } from '../../../i18n/coreText';
import { Sheet } from '../composer/Sheet';
import { useDropWaitingReply } from '../transcript/QuestionReply';
import { fittingActions } from './fittingActions';
import type { GlyphName } from './icons';
import { ICON_BUTTON, WorkButton, WorkMenuList } from './workItemParts';

export type RowAction = {
  key: string;
  /** Its words and icon in the menu. */
  label: string;
  icon: GlyphName;
  onPress: () => void;
  disabled?: boolean;
  /** It opens something over the chat, which iOS shows only once the menu has gone. */
  opens?: boolean;
  /** Something of the user's waits behind it (an unsent comment): the dots show it while it is behind them. */
  hasDot?: boolean;
  /** It stands at the line's left end. */
  start?: boolean;
  /** The button. `whole` is false for the main one on a line narrower than its words, which then wrap. */
  button: (whole: boolean) => ReactNode;
};

const GAP = 6;

/** The three dots, and the sheet with `actions`, each with its icon and words. */
export function MoreActions({
  card,
  title,
  actions,
  inSheet = false,
}: {
  /** The card the actions belong to: another one in its place closes the menu. */
  card: string;
  title: string;
  actions: readonly RowAction[];
  /** The line stands in a sheet, which itself waits with what an action opens. */
  inSheet?: boolean;
}) {
  const [openFor, setOpenFor] = useState<string | null>(null);
  const afterMenu = useRef<(() => void) | null>(null);
  useDropWaitingReply(afterMenu);
  return (
    <>
      <WorkButton
        iconOnly
        icon="dots"
        label={coreText('More')}
        hasDot={actions.some((action) => action.hasDot === true)}
        onPress={() => setOpenFor(card)}
      />
      <Sheet
        visible={openFor === card}
        onClose={() => setOpenFor(null)}
        onDismissed={() => {
          const run = afterMenu.current;
          afterMenu.current = null;
          run?.();
        }}
        title={title}
      >
        <WorkMenuList
          rows={actions.map((action) => ({
            label: action.label,
            icon: action.icon,
            disabled: action.disabled,
            run: () => {
              if (action.opens === true && !inSheet && Platform.OS === 'ios') afterMenu.current = action.onPress;
              else action.onPress();
            },
          }))}
          onCopied={() => setOpenFor(null)}
          onPick={() => undefined}
        />
      </Sheet>
    </>
  );
}

/**
 * The room a line of buttons has in a box it shares with other content: `probe` goes into that box, whose sides are
 * `pad` wide, and measures what is between them.
 */
export function useRowRoom(pad: number): [ReactNode, number] {
  const view = useRef<ViewInstance>(null);
  const [room, setRoom] = useState(0);
  const measure = () => {
    const width = view.current?.getBoundingClientRect?.().width ?? 0;
    if (width > 0) setRoom(width);
  };
  useLayoutEffect(measure);
  return [
    <View
      key="room"
      ref={view}
      collapsable={false}
      pointerEvents="none"
      style={[styles.probe, { left: pad, right: pad }]}
      onLayout={measure}
    />,
    room,
  ];
}

export function ActionRow({
  card,
  title,
  actions,
  order,
  lead,
  inSheet,
  room,
  style,
}: {
  card: string;
  /** Over the menu. */
  title: string;
  /** From left to right. */
  actions: readonly RowAction[];
  /** Their keys by use, the main one first. */
  order: readonly string[];
  /** Quiet content that takes what the buttons leave, left of them; it gives way to them. */
  lead?: ReactNode;
  inSheet?: boolean;
  /** As wide as its buttons, in this much room (`useRowRoom`), instead of the whole line. */
  room?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const line = useRef<ViewInstance>(null);
  const items = useRef(new Map<string, ViewInstance>());
  const [measured, setMeasured] = useState<{ line: number; widths: Record<string, number> } | null>(null);
  const measure = () => {
    const own = line.current?.getBoundingClientRect?.().width ?? 0;
    const widths: Record<string, number> = {};
    for (const [key, view] of items.current) widths[key] = Math.ceil(view.getBoundingClientRect().width);
    // Nothing is laid out while the chat is out of sight: what was measured stays.
    if (own <= 0 || actions.some(({ key }) => (widths[key] ?? 0) <= 0)) return;
    setMeasured((was) =>
      was !== null && was.line === own && actions.every(({ key }) => was.widths[key] === widths[key])
        ? was
        : { line: own, widths },
    );
  };
  // Before the line is first drawn, so no button shows and goes away again. `onLayout` hears a width or text size that
  // changes while nothing draws the line again.
  useLayoutEffect(measure);
  const space = room ?? measured?.line ?? 0;
  const keys = order.filter((key) => actions.some((action) => action.key === key));
  const ready = measured !== null && space > 0;
  const shown = ready
    ? fittingActions(keys, measured.widths, space - (lead != null ? GAP : 0), GAP, ICON_BUTTON)
    : keys;
  const hidden = actions.filter(({ key }) => !shown.includes(key));
  const main = keys[0];
  // The main button alone is wider than the line: its words wrap.
  const tight =
    ready &&
    main !== undefined &&
    (measured.widths[main] ?? 0) + (hidden.length > 0 ? GAP + ICON_BUTTON : 0) + (lead != null ? GAP : 0) > space;
  const visible = actions.filter(({ key }) => shown.includes(key));
  const firstAtEnd = visible.find((action) => action.start !== true)?.key;
  return (
    <View
      ref={line}
      collapsable={false}
      onLayout={measure}
      style={[styles.line, room !== undefined && { maxWidth: room > 0 ? room : '100%' }, style, !ready && styles.unmeasured]}
    >
      {/* Every button at its whole width, never seen: what decides which ones fit. */}
      <View
        style={styles.measure}
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        {actions.map((action) => (
          <View
            key={action.key}
            ref={(view: ViewInstance | null) => {
              if (view === null) items.current.delete(action.key);
              else items.current.set(action.key, view);
            }}
            collapsable={false}
            style={styles.item}
            onLayout={measure}
          >
            {action.button(true)}
          </View>
        ))}
      </View>
      {lead != null ? <View style={styles.lead}>{lead}</View> : null}
      {visible.map((action) => {
        const squeezed = tight && action.key === main;
        return (
          <View
            key={action.key}
            style={[
              styles.item,
              squeezed && styles.squeezed,
              lead == null && room === undefined && action.key === firstAtEnd && styles.atEnd,
            ]}
          >
            {action.button(!squeezed)}
          </View>
        );
      })}
      {hidden.length > 0 ? <MoreActions card={card} title={title} actions={hidden} inSheet={inSheet} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: 'row', alignItems: 'center', gap: GAP, minWidth: 0 },
  unmeasured: { opacity: 0 },
  lead: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: GAP, overflow: 'hidden' },
  item: { flexDirection: 'row', alignItems: 'center', flexShrink: 0 },
  squeezed: { flexShrink: 1, minWidth: 0 },
  atEnd: { marginLeft: 'auto' },
  // Out of the flow, and wide enough that no button's words wrap.
  measure: { position: 'absolute', left: 0, top: 0, width: 10000, opacity: 0, alignItems: 'flex-start' },
  probe: { position: 'absolute', top: 0, height: 1 },
});
