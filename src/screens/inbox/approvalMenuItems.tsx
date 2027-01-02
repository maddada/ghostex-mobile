/** What a held approval's menu says above Allow and Deny: why the agent asks, then exactly what it would run and where. */

import { StyleSheet, Text, View } from 'react-native';

import { ApprovalCommandBox } from '../../chat/native/cards/ApprovalText';
import { PlainStep } from '../../chat/native/cards/PlainStep';
import { nameWithBreaks } from '../../components/common/nameBreaks';
import type { ContextMenuItem } from '../../components/sessions/ContextMenu';
import { InboxCopy } from '../../copy';
import type { InboxItem } from '../../inbox/list';
import { useAppearance } from '../../theme/useAppearance';

type Allows = NonNullable<InboxItem['allows']>;

/** `masked`: the menu masks its own words in Broadcast mode, but not what is drawn here. */
export function approvalMenuItems(
  allows: Allows | null,
  masked: (words: string) => string,
  step: InboxItem['step'],
): ContextMenuItem[] {
  const render = step !== null
    ? () => (
        <View style={styles.column}>
          <PlainStep step={step} masked={masked} />
        </View>
      )
    : allows !== null
      ? () => (
          <WhatItAllows
            code={masked(allows.code)}
            path={masked(allows.path)}
            more={masked(allows.more)}
            why={masked(allows.why)}
          />
        )
      : null;
  if (render === null) return [];
  return [
    { kind: 'custom', key: 'allows', render },
    { kind: 'separator', key: 'allows-line' },
  ];
}

/** `path` is where a command runs or the file it changes; for a permission card it is the agent's whole sentence. */
const isPlace = (path: string): boolean => /^(?:~|\/|\\|[A-Za-z]:[\\/])/u.test(path) || !/\s/u.test(path);

function WhatItAllows({ code, path, more, why }: Allows) {
  const appearance = useAppearance();
  const place = path.length > 0 && isPlace(path);
  return (
    <View style={styles.column}>
      {[why, place ? '' : path].map((words, index) =>
        words.length > 0 ? (
          <Text key={index} selectable style={[styles.why, { color: appearance.foreground }]}>
            {words}
          </Text>
        ) : null,
      )}
      {/* `compact`: no scroll box of its own, so no end of a long command is out of sight above Allow. */}
      {code.length > 0 ? <ApprovalCommandBox display={null} command={code} shell={false} cut={more} compact /> : null}
      {place ? (
        <Text style={[styles.path, { color: appearance.muted }]}>
          {InboxCopy.inFolder.replace('{path}', nameWithBreaks(path))}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  column: { paddingHorizontal: 10, paddingTop: 2, paddingBottom: 6, gap: 8 },
  why: { fontSize: 14, lineHeight: 19 },
  path: { fontSize: 12, lineHeight: 16 },
});
