/**
 * The Inbox's Pings header (gx-chat-core `extras::inbox_pings`, the dock's `pings`): "Pings" over
 * the asks at the top of the open Inbox, drawn as the Statuses header is. A tap folds or unfolds
 * the pings (the core keeps the fold); while they show it carries a ⋯ left of the chevron whose sheet
 * has Snooze all (the dock's snooze lengths) and Mark all read. The phone only lays out what the
 * core gives; an older core sends no `pings` and the rows sit under the Inbox bar as before.
 *
 * CDXC:Coordinators 2026-12-07 SEE-ALSO: the user's decision lives in the main repo's
 * packages/gx-chat-core/src/extras/inbox_pings.rs; the desktop draws the same header
 * (apps/desktop/src/app/native_chat/inbox_pings.rs).
 */
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { CountBadge } from '../../../components/common/CountBadge';

import type { ChatDocument } from '../../rust/document';
import { FoldChevron } from '../transcript/foldChevron';
import { animateNextFold } from '../transcript/foldMotion';
import { PROSE_LINE, PROSE_SIZE, themedStyles, useTranscriptTheme } from '../transcript/theme';
import { Sheet } from '../composer/Sheet';
import { Glyph } from './icons';
import { ASKS_GROUP_NAME } from './inboxLabels';
import { arr, isTrue, obj, str, type JsonRecord } from './json';
import { WorkMenuButton, WorkMenuList, type WorkMenuRow } from './workItemParts';

/** The dock's Pings header, or null from an older core or with no ping. */
export function dockPings(document: ChatDocument | null): JsonRecord | null {
  return obj(obj(document?.workDock)?.pings);
}

/** Whether the pings show: always without a header, else while it is not folded. */
export function pingsOpen(value: JsonRecord | null): boolean {
  return value === null || !isTrue(value, 'folded');
}

/** The header: the pings' dot, "Pings", a ⋯ (Snooze all, Mark all read) while open, the chevron. */
export function PingsHeader({
  value,
  dispatch,
  openOverride,
  onToggle,
}: {
  value: JsonRecord;
  dispatch: (action: never) => void;
  openOverride?: boolean;
  onToggle?: () => void;
}) {
  const P = useTranscriptTheme();
  const styles = useStyles();
  const open = openOverride ?? pingsOpen(value);
  const label = str(value, 'label') || ASKS_GROUP_NAME;
  const toggle = obj(value.toggle);
  const snoozeAll = obj(value.snoozeAll);
  const markAll = obj(value.markAllRead);
  const markAllCommand = obj(markAll?.command);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ expanded: open }}
      style={({ pressed }) => [styles.head, pressed && { backgroundColor: P.ink(0.04) }]}
      onPress={() => {
        if (onToggle !== undefined) {
          onToggle();
          return;
        }
        if (toggle === null) return;
        animateNextFold();
        dispatch(toggle as never);
      }}
    >
      <Glyph name="circle-dot" size={13} color={P.cardMuted} />
      <View style={styles.headMain}>
        <Text style={styles.headLabel} numberOfLines={1}>
          {label}
        </Text>
        {/* CDXC:Coordinators 2026-12-10 SEE-ALSO: the count badge sets section headers apart
            (apps/desktop/src/app/native_chat/work_cards.rs `dock_sticky`). */}
        {typeof value.count === 'number' && value.count > 0 ? (
          <CountBadge count={value.count} light={P.light} />
        ) : null}
      </View>
      {open ? (
        <DockHeaderMore
          label="More ping actions"
          title={label}
          dispatch={dispatch}
          rows={[
            ...(snoozeAll !== null
              ? [
                  {
                    label: str(snoozeAll, 'label') || 'Snooze all',
                    icon: 'moon' as const,
                    snooze: arr(snoozeAll.choices)
                      .map(obj)
                      .filter((choice): choice is JsonRecord => choice !== null),
                  },
                ]
              : []),
            ...(markAllCommand !== null
              ? [{ label: str(markAll, 'label') || 'Mark all read', icon: 'check' as const, command: markAllCommand }]
              : []),
          ]}
        />
      ) : null}
      <FoldChevron open={open} half size={12} color={P.cardMuted} />
    </Pressable>
  );
}

/**
 * A dock header's ⋯ (the Pings and Statuses headers), left of the chevron: a sheet with `rows`.
 * Nothing shows with no row.
 *
 * CDXC:Coordinators 2026-12-10 DECISION: User: "please move snooze all and mark all read on the
 * headers of pings and statuses to be under 3 dots that appear to the left of the chevron". The
 * desktop matches (main repo apps/desktop/src/app/native_chat/inbox_pings.rs `dock_header_more_button`).
 */
export function DockHeaderMore({
  label,
  title,
  rows,
  dispatch,
}: {
  label: string;
  title: string;
  rows: WorkMenuRow[];
  dispatch: (action: never) => void;
}) {
  const [menu, setMenu] = useState(false);
  if (rows.length === 0) return null;
  return (
    <>
      <WorkMenuButton label={label} active={menu} onPress={() => setMenu(true)} />
      <Sheet visible={menu} onClose={() => setMenu(false)} title={title}>
        <WorkMenuList
          rows={rows}
          onPick={(command) => {
            setMenu(false);
            dispatch(command as never);
          }}
        />
      </Sheet>
    </>
  );
}

const useStyles = themedStyles((P) => ({
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 6,
    paddingHorizontal: 8,
    borderRadius: 8,
  },
  headMain: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 6 },
  headLabel: { fontSize: PROSE_SIZE, lineHeight: PROSE_LINE, color: P.muted },
}));
