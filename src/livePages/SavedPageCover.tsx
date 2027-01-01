/**
 * What a Live page's sheet shows until the page itself stands: first the picture on its card, which the phone has drawn
 * already, then the copy it kept of the page (`savedPages.ts`), drawn with Ghostex's page kit alone. It takes no touches,
 * and fades once the page is there.
 *
 * The picture comes first because a copy is a web view too: that takes a part of a second, and would hold up the sheet.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Image, StyleSheet, useWindowDimensions, View } from 'react-native';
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

/** How long the copy waits for the pictures at its top, which the card's picture shows already. */
const PICTURES_MS = 1000;

/** Says when the copy has been drawn; with `pictures`, also those on its first screen. */
const drawnScript = (pictures: boolean): string => `(() => {
  if (location.protocol === 'about:' && !document.querySelector('meta')) return;
  const say = () => requestAnimationFrame(() => requestAnimationFrame(() => {
    try { window.ReactNativeWebView.postMessage('drawn'); } catch (_) {}
  }));
  const wait = () => {
    const missing = ${pictures} ? [...document.images].filter((one) => !one.complete && one.getBoundingClientRect().top < innerHeight) : [];
    const there = missing.map((one) => new Promise((done) => {
      one.addEventListener('load', done, { once: true });
      one.addEventListener('error', done, { once: true });
    }));
    Promise.race([Promise.all(there), new Promise((done) => setTimeout(done, ${PICTURES_MS}))]).then(say);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wait, { once: true });
  else wait();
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
  /** What the sheet is made of, behind it all; null over an artwork. */
  surface: string | null;
  /** The page itself stands: this goes. */
  over: boolean;
  onDrawn: () => void;
}) {
  const [copy, setCopy] = useState<{ source: { html: string; baseUrl: string }; script: string } | null>(null);
  /** The copy stands: the card's picture goes in the same step, so nothing of the two is ever seen double. */
  const [copyStands, setCopyStands] = useState(false);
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
  // Never with the sheet's first picture, which a web view holds up: behind the card's picture it comes after the slide.
  const slid = useAfterSheetSlide();
  const copyComes = page !== null && (slid || !hasPicture);
  useEffect(() => {
    if (!copyComes || page === null) return;
    const html = savedPageHtml(page, light ? 'light' : 'dark', newNonce());
    setCopy((has) => has ?? { source: { html, baseUrl: url }, script: drawnScript(hasPicture) });
    // Made once for each page shown.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [copyComes]);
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

  if (gone || (copy === null && picture === null)) return null;
  return (
    <Animated.View
      testID="page-cover"
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      // Not see-through, as the picture and the copy are: the page below is painted well before it stands. Over an artwork
      // the sheet hides the page until then.
      style={[StyleSheet.absoluteFill, surface !== null && { backgroundColor: surface }, { opacity: shown }]}
    >
      {picture !== null && !copyStands ? (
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
      ) : null}
      {copy !== null ? (
        <View style={[StyleSheet.absoluteFill, { opacity: copyStands ? 1 : 0 }]}>
          <WebView<object>
            source={copy.source}
            originWhitelist={['*']}
            style={styles.copy}
            injectedJavaScriptBeforeContentLoaded={lookScript}
            injectedJavaScript={`${lookScript}\n${copy.script}`}
            onMessage={() => {
              setCopyStands(true);
              onDrawn();
            }}
            // Only what was put in it: it goes nowhere.
            onShouldStartLoadWithRequest={(request) => bare(request.url) === bare(url) || request.url.startsWith('about:')}
            scalesPageToFit={false}
            setSupportMultipleWindows={false}
            scrollEnabled={false}
            mediaPlaybackRequiresUserAction
          />
        </View>
      ) : null}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  copy: { flex: 1, backgroundColor: 'transparent' },
  pictureRoom: { ...StyleSheet.absoluteFill, overflow: 'hidden' },
  fade: { position: 'absolute', left: 0, right: 0, height: FADE_HEIGHT },
});
