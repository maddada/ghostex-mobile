/**
 * What a Live page's sheet shows until the page itself stands: the picture on its card, which the phone has drawn already.
 * It takes no touches, and fades once the page is there. Without a picture the sheet's own circle shows.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Image, StyleSheet, useWindowDimensions, View } from 'react-native';

import { VerticalFade } from '../chat/native/transcript/verticalFade';
import { pageThumbnailKey, usePageThumbnailStore } from '../chat/native/transcript/pageThumbnails';
import { isBroadcastModeOn } from '../settingsSync/broadcastMode';

const FADE_MS = 90;
/** The card's picture is the top of the page at a computer's width. */
const PICTURE_RATIO = 1.6;
/** On it a page has its text in the middle, this much of the width, and its first line this far down (the page kit's text
 * column). */
const TEXT_SHARE = 0.6;
const FIRST_LINE_SHARE = 0.032;
/** On the phone the text has this much beside it, and its first line stands this far down (points). */
const TEXT_MARGIN = 14;
const FIRST_LINE = 40;
const FADE_HEIGHT = 72;

export function PageCover({
  pageId,
  light,
  surface,
  over,
  onDrawn,
}: {
  pageId: string;
  light: boolean;
  /** What the sheet is made of, behind it all; null over an artwork. */
  surface: string | null;
  /** The page itself stands: this goes. */
  over: boolean;
  onDrawn: () => void;
}) {
  const { width } = useWindowDimensions();
  const shown = useRef(new Animated.Value(1)).current;
  const [gone, setGone] = useState(false);
  useEffect(() => {
    if (!over) return undefined;
    const fade = Animated.timing(shown, { toValue: 0, duration: FADE_MS, useNativeDriver: true });
    fade.start(() => setGone(true));
    return () => fade.stop();
  }, [over, shown]);
  const theme = light ? 'light' : 'dark';
  const picture = usePageThumbnailStore((state) => {
    if (isBroadcastModeOn()) return null;
    const has = [true, false].map((answered) => state.pages[pageThumbnailKey(pageId, answered, theme)]);
    return has.find((one) => one?.png != null) ?? null;
  });
  const hasPicture = picture !== null;
  useEffect(() => {
    if (hasPicture) onDrawn();
    // Said once per page shown.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasPicture]);
  const place = useMemo(() => {
    const wide = (width - 2 * TEXT_MARGIN) / TEXT_SHARE;
    return {
      width: wide,
      height: wide / PICTURE_RATIO,
      marginLeft: (width - wide) / 2,
      marginTop: Math.max(0, FIRST_LINE - wide * FIRST_LINE_SHARE),
    };
  }, [width]);

  if (gone || picture === null) return null;
  return (
    <Animated.View
      testID="page-cover"
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      // Not see-through, as the picture is: the page below is painted well before it stands. Over an artwork the sheet
      // hides the page until then.
      style={[StyleSheet.absoluteFill, surface !== null && { backgroundColor: surface }, { opacity: shown }]}
    >
      <View style={styles.pictureRoom}>
        <Image
          source={{ uri: `data:image/${picture.format};base64,${picture.png}` }}
          style={place}
          resizeMode="stretch"
          fadeDuration={0}
          accessibilityIgnoresInvertColors
        />
        {surface !== null ? (
          <VerticalFade
            id="page-cover-fade"
            color={surface}
            from={0}
            to={1}
            style={[styles.fade, { top: place.marginTop + place.height - FADE_HEIGHT }]}
          />
        ) : null}
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  pictureRoom: { ...StyleSheet.absoluteFill, overflow: 'hidden' },
  fade: { position: 'absolute', left: 0, right: 0, height: FADE_HEIGHT },
});
