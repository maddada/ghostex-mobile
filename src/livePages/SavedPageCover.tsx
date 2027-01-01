/**
 * What a Live page's sheet shows until the page itself stands: first the picture on its card, which the phone has drawn
 * already, then the copy it kept of the page (`savedPages.ts`), drawn with Ghostex's page kit alone. It takes no touches,
 * and fades once the page is there.
 *
 * The picture comes first because a copy is a web view too: that takes a part of a second, and would hold up the sheet.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Image, StyleSheet, useWindowDimensions } from 'react-native';
import { WebView } from 'react-native-webview';

import { VerticalFade } from '../chat/native/transcript/verticalFade';
import { pageThumbnailKey, usePageThumbnailStore } from '../chat/native/transcript/pageThumbnails';
import { useAfterSheetSlide } from '../components/common/useSheetPresence';
import { isBroadcastModeOn } from '../settingsSync/broadcastMode';
import { savedPageHtml, type SavedPage } from './savedPages';

const FADE_MS = 90;
/** The card's picture is the top of the page at a computer's width. */
const PICTURE_RATIO = 1.6;
/** On it a page has its text in the middle, this much of the width, and its first line this far down (the page kit's text
 * column; a page that fills the window by itself says so with `data-gx-app`). */
const TEXT_SHARE = 0.6;
const FIRST_LINE_SHARE = 0.032;
/** On the phone the text has this much beside it, and its first line stands this far down (points). */
const TEXT_MARGIN = 14;
const FIRST_LINE = 40;
const FADE_HEIGHT = 72;

/** Says when the copy has been drawn: its pictures may still come. */
const DRAWN_SCRIPT = `(() => {
  if (location.protocol === 'about:' && !document.querySelector('meta')) return;
  const say = () => requestAnimationFrame(() => requestAnimationFrame(() => {
    try { window.ReactNativeWebView.postMessage('drawn'); } catch (_) {}
  }));
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', say, { once: true });
  else say();
})();true;`;

const bare = (address: string): string => address.split('#')[0];

const newNonce = (): string => Array.from({ length: 4 }, () => Math.random().toString(36).slice(2)).join('');

export function SavedPageCover({
  page,
  pageId,
  light,
  url,
  lookScript,
  surface,
  over,
  onDrawn,
}: {
  /** The copy; null where the phone has none, and the card's picture stays. */
  page: SavedPage | null;
  pageId: string;
  light: boolean;
  /** The page's own address, for its pictures. */
  url: string;
  /** The sheet's backdrop inside the page (`pageArtBackdrop.ts`). */
  lookScript: string;
  /** What the sheet is made of, for the picture's lower end to run into; null over an artwork. */
  surface: string | null;
  /** The page itself stands: this goes. */
  over: boolean;
  onDrawn: () => void;
}) {
  const [source, setSource] = useState<{ html: string; baseUrl: string } | null>(null);
  const { width } = useWindowDimensions();
  const shown = useRef(new Animated.Value(1)).current;
  /** 0 the picture, 1 the copy. */
  const copyShown = useRef(new Animated.Value(0)).current;
  const pictureShown = useRef(copyShown.interpolate({ inputRange: [0, 1], outputRange: [1, 0] })).current;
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
  // Never with the sheet's first picture, which a web view holds up: behind the card's picture it comes after the slide.
  const slid = useAfterSheetSlide();
  const copyComes = page !== null && (slid || !hasPicture);
  useEffect(() => {
    if (!copyComes || page === null) return;
    setSource((has) => has ?? { html: savedPageHtml(page, light ? 'light' : 'dark', newNonce()), baseUrl: url });
  }, [copyComes, page, light, url]);
  const place = useMemo(() => {
    const inColumn = page === null || !/<html[^>]*\sdata-gx-app/iu.test(page.html);
    const wide = inColumn ? (width - 2 * TEXT_MARGIN) / TEXT_SHARE : width;
    return {
      width: wide,
      height: wide / PICTURE_RATIO,
      marginLeft: (width - wide) / 2,
      marginTop: inColumn ? Math.max(0, FIRST_LINE - wide * FIRST_LINE_SHARE) : 0,
    };
  }, [page, width]);

  if (gone || (source === null && picture === null)) return null;
  return (
    <Animated.View
      testID="page-cover"
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[StyleSheet.absoluteFill, { opacity: shown }]}
    >
      {picture !== null ? (
        <Animated.View style={[styles.pictureRoom, { opacity: pictureShown }]}>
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
        </Animated.View>
      ) : null}
      {source !== null ? (
        <Animated.View style={[StyleSheet.absoluteFill, { opacity: copyShown }]}>
          <WebView<object>
            source={source}
            originWhitelist={['*']}
            style={styles.copy}
            injectedJavaScriptBeforeContentLoaded={lookScript}
            injectedJavaScript={`${lookScript}\n${DRAWN_SCRIPT}`}
            onMessage={() => {
              Animated.timing(copyShown, { toValue: 1, duration: FADE_MS, useNativeDriver: true }).start();
              onDrawn();
            }}
            // Only what was put in it: it goes nowhere.
            onShouldStartLoadWithRequest={(request) => bare(request.url) === bare(url) || request.url.startsWith('about:')}
            scalesPageToFit={false}
            setSupportMultipleWindows={false}
            scrollEnabled={false}
            mediaPlaybackRequiresUserAction
          />
        </Animated.View>
      ) : null}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  copy: { flex: 1, backgroundColor: 'transparent' },
  pictureRoom: { ...StyleSheet.absoluteFill, overflow: 'hidden' },
  fade: { position: 'absolute', left: 0, right: 0, height: FADE_HEIGHT },
});
