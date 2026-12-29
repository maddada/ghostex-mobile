/** One Live page as a card: its picture, its title, where it is from, and the words it was found by. */

import { Pressable, StyleSheet, Text, View } from 'react-native';

import { LivePagesCopy } from '../copy/livePages';
import type { Matcher, Ranges } from '../search/match';
import { StarGlyph } from '../components/sessions/icons';
import { FIND_STAR_COLOR } from '../find/findStyles';
import { sessionSearchRelativeTime } from '../sessions/sessionSearch';
import type { Appearance } from '../theme/useAppearance';
import PagePicture from './PagePicture';
import type { ListedPage } from './useLivePages';

function Marked({ text, ranges, styles }: { text: string; ranges: Ranges; styles: PageCardStyles }) {
  const parts = ranges.map(([start, end], index) => (
    <Text key={start}>
      {text.slice(ranges[index - 1]?.[1] ?? 0, start)}
      <Text style={styles.hit}>{text.slice(start, end)}</Text>
    </Text>
  ));
  return (
    <>
      {parts}
      {text.slice(ranges[ranges.length - 1]?.[1] ?? 0)}
    </>
  );
}

export default function PageCard({
  page,
  computer,
  matcher,
  shown,
  nowMs,
  styles,
  onOpen,
}: {
  page: ListedPage;
  /** The name of its computer, '' while there is only one. */
  computer: string;
  /** Marks the words it was found by; null while the texts are hidden. */
  matcher: Matcher | null;
  /** A text as it may be shown (hidden in Broadcast mode). */
  shown: (text: string) => string;
  nowMs: number;
  styles: PageCardStyles;
  onOpen: (page: ListedPage) => void;
}) {
  const title = shown(page.title);
  const snippet = shown(page.snippet);
  const state = page.waiting ? LivePagesCopy.waiting : page.answered ? LivePagesCopy.answered : '';
  const where = [shown(page.project), shown(computer)].filter((part) => part.length > 0).join(' · ');
  const time = sessionSearchRelativeTime(page.at, nowMs);
  const marks = (text: string): Ranges => matcher?.marks(text) ?? [];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[
        title,
        page.video ? LivePagesCopy.hasVideo : '',
        page.starred ? LivePagesCopy.starred : '',
        state,
        where,
        snippet,
      ]
        .filter((part) => part.length > 0)
        .join(', ')}
      onPress={() => onOpen(page)}
      style={({ pressed }) => [styles.card, pressed ? styles.cardPressed : null]}
    >
      <PagePicture
        machineId={page.machineId}
        pageId={page.id}
        video={page.video}
        width={480}
        style={styles.picture}
      />
      <View style={styles.words}>
        <Text style={styles.title} numberOfLines={2}>
          <Marked text={title} ranges={marks(title)} styles={styles} />
        </Text>
        {snippet.length > 0 ? (
          <Text style={styles.snippet} numberOfLines={3}>
            {page.fromAnswers ? <Text style={styles.who}>{`${LivePagesCopy.you}: `}</Text> : null}
            <Marked text={snippet} ranges={marks(snippet)} styles={styles} />
          </Text>
        ) : null}
        <Text style={styles.meta} numberOfLines={1}>
          {[where, time].filter((part) => part.length > 0).join(' · ')}
        </Text>
        {state.length > 0 || page.starred ? (
          <View style={styles.state}>
            {page.starred ? <StarGlyph size={12} color={FIND_STAR_COLOR} filled /> : null}
            {state.length > 0 ? (
              <Text style={[styles.meta, page.waiting ? styles.waiting : null]} numberOfLines={1}>
                {state}
              </Text>
            ) : null}
          </View>
        ) : null}
      </View>
    </Pressable>
  );
}

export type PageCardStyles = ReturnType<typeof createPageCardStyles>;

export const createPageCardStyles = (appearance: Appearance) =>
  StyleSheet.create({
    card: { flex: 1, minWidth: 0, borderRadius: 14, overflow: 'hidden', backgroundColor: appearance.panel },
    cardPressed: { backgroundColor: appearance.cardActive },
    picture: { width: '100%', aspectRatio: 1.6 },
    words: { paddingHorizontal: 11, paddingTop: 9, paddingBottom: 11, gap: 3 },
    title: { color: appearance.foreground, fontSize: 13.5, lineHeight: 18, fontWeight: '600' },
    snippet: { color: appearance.muted, fontSize: 12.5, lineHeight: 17 },
    who: { color: appearance.foreground, fontWeight: '600' },
    hit: { color: appearance.foreground, backgroundColor: appearance.neutralFillPressed, fontWeight: '600' },
    meta: { flexShrink: 1, color: appearance.muted, fontSize: 12, lineHeight: 16 },
    state: { flexDirection: 'row', alignItems: 'center', gap: 5 },
    waiting: { color: appearance.foreground, fontWeight: '600' },
  });
