/**
 * The Web Preview's list: the web pages that answer, then one closed row with the other programs. Every row is two
 * lines tall whatever is known about it, so one that gets its name later moves nothing.
 */

import { useState } from 'react';
import { Image, Pressable, Text, View } from 'react-native';

import { useWasmMaskedTexts } from '../../broadcast/wasmMask';
import { NoticeCard } from '../../components/common/NoticeCard';
import { WorldGlyph } from '../../components/sessions/icons';
import { WebPreviewCopy } from '../../copy';
import { isPortShareBlocked } from '../../sharing/api';
import { useAppearance } from '../../theme/useAppearance';
import type { PortListRow } from '../../webPreview/portSections';
import type { RemoteListeningPort } from '../../webPreview/ports';
import { useWebPreviewStyles } from './styles';

type RowActions = {
  onOpen: (entry: RemoteListeningPort) => void;
  canShare: boolean;
  sharedPorts: ReadonlySet<number>;
  onShare: (entry: RemoteListeningPort, title: string) => void;
};

export function PortSections({
  pages,
  other,
  searching,
  opensAddress,
  pagesKnown,
  ...actions
}: RowActions & {
  pages: readonly PortListRow[];
  other: readonly PortListRow[];
  /** What is typed has narrowed the list down: the other programs it finds show at once. */
  searching: boolean;
  /** What is typed is an address Open goes to. */
  opensAddress: boolean;
  /** False when nobody could say which of these have a web page. */
  pagesKnown: boolean;
}) {
  const styles = useWebPreviewStyles();
  const [otherOpen, setOtherOpen] = useState(false);
  const expanded = searching || otherOpen;
  const rows = (list: readonly PortListRow[], divided: boolean) =>
    list.map((row, index) => (
      <PortRow key={row.entry.port} row={row} divided={divided || index > 0} {...actions} />
    ));
  if (searching && pages.length === 0 && other.length === 0) {
    return (
      <Text style={styles.emptyRow}>{opensAddress ? WebPreviewCopy.noMatchesOpen : WebPreviewCopy.noMatches}</Text>
    );
  }
  return (
    <View style={styles.portSections}>
      {pages.length > 0 ? (
        <View style={styles.listSection}>{rows(pages, false)}</View>
      ) : searching || !pagesKnown ? null : (
        <NoticeCard icon="world" title={WebPreviewCopy.pagesEmptyTitle} detail={WebPreviewCopy.pagesEmpty} />
      )}
      {other.length > 0 ? (
        <View style={styles.listSection}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${WebPreviewCopy.otherSection}, ${other.length}`}
            accessibilityState={{ expanded, disabled: searching }}
            disabled={searching}
            style={({ pressed }) => [styles.portSectionHeader, pressed && styles.portRowPressed]}
            onPress={() => setOtherOpen((open) => !open)}
          >
            <Text style={styles.sectionChevron}>{expanded ? '▾' : '▸'}</Text>
            <View style={styles.portRowBody}>
              <Text style={styles.portSectionTitle}>{WebPreviewCopy.otherSection}</Text>
              <Text style={styles.portRowDescription}>{WebPreviewCopy.otherDescription}</Text>
            </View>
            <Text style={styles.portSectionCount}>{other.length}</Text>
          </Pressable>
          {expanded ? rows(other, true) : null}
        </View>
      ) : null}
    </View>
  );
}

/** Where the pages will stand while the computer is asked for the first time. */
export function PortSectionsPlaceholder() {
  const styles = useWebPreviewStyles();
  return (
    <View style={styles.listSection} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {[0, 1].map((index) => (
        <View key={index} style={[styles.portRow, index > 0 && styles.portRowDivided]}>
          <View style={styles.portRowIcon} />
          <View style={styles.portRowBody}>
            <View style={[styles.placeholderLine, styles.placeholderTitle]} />
            <View style={[styles.placeholderLine, styles.placeholderDetail]} />
          </View>
        </View>
      ))}
    </View>
  );
}

function PortRow({
  row,
  divided,
  onOpen,
  canShare,
  sharedPorts,
  onShare,
}: RowActions & { row: PortListRow; divided: boolean }) {
  const appearance = useAppearance();
  const styles = useWebPreviewStyles();
  const [failedIcon, setFailedIcon] = useState<string | null>(null);
  const icon = row.entry.web?.faviconDataUrl;
  const shared = sharedPorts.has(row.entry.port);
  const blocked = isPortShareBlocked(row.entry.port, row.entry.command);
  const green = appearance.light ? '#168049' : '#34d399';
  // Page titles and addresses are the user's own; the labels carry them too.
  const masked = useWasmMaskedTexts([row.title, row.detail]);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={WebPreviewCopy.openRowLabel(masked(row.title), masked(row.detail))}
      onPress={() => onOpen(row.entry)}
      style={({ pressed }) => [styles.portRow, divided && styles.portRowDivided, pressed && styles.portRowPressed]}
    >
      <View style={styles.portRowIcon}>
        {icon && icon !== failedIcon ? (
          <Image source={{ uri: icon }} style={styles.portFavicon} onError={() => setFailedIcon(icon)} />
        ) : row.storybook ? (
          <Text style={styles.storybookIcon}>S</Text>
        ) : (
          <WorldGlyph size={16} color={appearance.muted} />
        )}
      </View>
      <View style={styles.portRowBody}>
        <Text numberOfLines={1} style={styles.portPageTitle}>
          {masked(row.title)}
        </Text>
        <Text numberOfLines={1} style={styles.portRowDescription}>
          {masked(row.detail)}
        </Text>
      </View>
      {canShare && blocked === null ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            shared
              ? WebPreviewCopy.sharedRowLabel(masked(row.title))
              : WebPreviewCopy.shareRowLabel(masked(row.title))
          }
          hitSlop={6}
          onPress={(event) => {
            event.stopPropagation();
            onShare(row.entry, row.title);
          }}
          style={({ pressed }) => [
            styles.pillButton,
            shared && {
              borderColor: `${green}55`,
              backgroundColor: `${green}20`,
            },
            pressed && styles.pillButtonPressed,
          ]}
        >
          <Text style={[styles.pillButtonLabel, shared && { color: green }]}>
            {shared ? WebPreviewCopy.shared : WebPreviewCopy.share}
          </Text>
        </Pressable>
      ) : null}
    </Pressable>
  );
}
