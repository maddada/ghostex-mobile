/**
 * What a Live page's sheet shows until the page itself stands: the copy the phone kept of it (`savedPages.ts`), drawn with
 * Ghostex's page kit alone, or the picture on its card. It takes no touches, and fades once the page is there.
 */

import { useEffect, useRef, useState } from 'react';
import { Animated, Image, StyleSheet, View } from 'react-native';
import { WebView } from 'react-native-webview';

import { pageThumbnailKey, usePageThumbnailStore } from '../chat/native/transcript/pageThumbnails';
import { isBroadcastModeOn } from '../settingsSync/broadcastMode';
import { savedPageHtml, type SavedPage } from './savedPages';

const FADE_MS = 90;
/** The card's picture is the top of the page at a computer's width. */
const PICTURE_RATIO = 1.6;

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
  over,
  onDrawn,
}: {
  /** The copy; null where the phone has none, and the card's picture stands in. */
  page: SavedPage | null;
  pageId: string;
  light: boolean;
  /** The page's own address, for its pictures. */
  url: string;
  /** The sheet's backdrop inside the page (`pageArtBackdrop.ts`). */
  lookScript: string;
  /** The page itself stands: this goes. */
  over: boolean;
  onDrawn: () => void;
}) {
  const [source] = useState(() =>
    page === null ? null : { html: savedPageHtml(page, light ? 'light' : 'dark', newNonce()), baseUrl: url },
  );
  const shown = useRef(new Animated.Value(source === null ? 1 : 0)).current;
  const [gone, setGone] = useState(false);
  useEffect(() => {
    if (!over) return undefined;
    const fade = Animated.timing(shown, { toValue: 0, duration: FADE_MS, useNativeDriver: true });
    fade.start(() => setGone(true));
    return () => fade.stop();
  }, [over, shown]);
  const theme = light ? 'light' : 'dark';
  const picture = usePageThumbnailStore((state) => {
    if (source !== null || isBroadcastModeOn()) return null;
    const has = [true, false].map((answered) => state.pages[pageThumbnailKey(pageId, answered, theme)]);
    return has.find((one) => one?.png != null) ?? null;
  });
  const hasPicture = picture !== null;
  useEffect(() => {
    if (hasPicture) onDrawn();
    // Said once per page shown.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasPicture]);

  if (gone || (source === null && picture === null)) return null;
  return (
    <Animated.View
      testID="page-cover"
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[StyleSheet.absoluteFill, { opacity: shown }]}
    >
      {source !== null ? (
        <WebView<object>
          source={source}
          originWhitelist={['*']}
          style={styles.copy}
          injectedJavaScriptBeforeContentLoaded={lookScript}
          injectedJavaScript={`${lookScript}\n${DRAWN_SCRIPT}`}
          onMessage={() => {
            if (!over) shown.setValue(1);
            onDrawn();
          }}
          // Only what was put in it: it goes nowhere.
          onShouldStartLoadWithRequest={(request) => bare(request.url) === bare(url) || request.url.startsWith('about:')}
          scalesPageToFit={false}
          setSupportMultipleWindows={false}
          scrollEnabled={false}
          mediaPlaybackRequiresUserAction
        />
      ) : (
        <View style={styles.pictureRoom}>
          <Image
            source={{ uri: `data:image/${picture!.format};base64,${picture!.png}` }}
            style={styles.picture}
            fadeDuration={0}
            accessibilityIgnoresInvertColors
          />
        </View>
      )}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  copy: { flex: 1, backgroundColor: 'transparent' },
  pictureRoom: { flex: 1, overflow: 'hidden' },
  picture: { width: '100%', aspectRatio: PICTURE_RATIO },
});
