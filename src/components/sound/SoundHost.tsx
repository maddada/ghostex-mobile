/**
 * Plays the sound of `soundStage.ts`, unseen: a page that streams it from the computer, mounted once over the screens
 * so a sound goes on while its row is scrolled away or its chat is left.
 *
 * The phone's native code plays only a call's live sound and a native player would wait for the next app build, so it
 * plays in the web view the app already ships, as past recordings do (`voice/RecordingPlayer.tsx`). It is loaded with
 * the stream's own address as its base, as the file viewer's player is (`docs/page.ts`).
 */

import { useCallback, useEffect, useMemo, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';

import { noteSoundNews, setSoundSeeker, useSoundStage, type SoundNews } from './soundStage';

function page(address: string, position: number): string {
  // Inside a script, `<` could end it.
  const source = JSON.stringify(address).replace(/</gu, '\\u003c');
  return `<!doctype html><html><body><script>
(function () {
  function say(news) { window.ReactNativeWebView.postMessage(JSON.stringify(news)); }
  var player = new Audio();
  window.player = player;
  player.addEventListener('loadedmetadata', function () {
    if (isFinite(player.duration)) say({ type: 'length', seconds: player.duration });
    if (${position} > 0) player.currentTime = ${position};
  });
  player.addEventListener('playing', function () { say({ type: 'playing' }); });
  player.addEventListener('ended', function () { say({ type: 'ended' }); });
  player.addEventListener('error', function () { say({ type: 'failed' }); });
  setInterval(function () {
    if (!player.paused) say({ type: 'position', seconds: player.currentTime });
  }, 250);
  player.src = ${source};
  player.play().catch(function (error) { if (error.name !== 'AbortError') say({ type: 'failed' }); });
})();
</script></body></html>`;
}

function readNews(data: string): SoundNews | null {
  try {
    const news = JSON.parse(data) as SoundNews;
    return typeof news === 'object' && news !== null && typeof news.type === 'string' ? news : null;
  } catch {
    return null;
  }
}

export function SoundHost() {
  const start = useSoundStage((stage) => stage.current?.start ?? null);
  const address = useSoundStage((stage) => stage.current?.address ?? null);
  return start === null || address === null ? null : <PlayingSound key={start} start={start} address={address} />;
}

function PlayingSound({ start, address }: { start: number; address: string }) {
  const web = useRef<WebView<object>>(null);
  const paused = useSoundStage((stage) => stage.current?.phase === 'paused');
  const source = useMemo(
    () => ({
      html: page(address, useSoundStage.getState().current?.position ?? 0),
      // A gallery's sound comes as its bytes, which have no origin.
      baseUrl: address.startsWith('data:') ? 'about:blank' : address,
    }),
    [address],
  );
  const run = useCallback((script: string) => {
    web.current?.injectJavaScript(`if (window.player) { ${script} } true;`);
  }, []);
  useEffect(() => {
    run(paused ? 'player.pause();' : 'player.play().catch(function () {});');
  }, [paused, run]);
  useEffect(() => {
    setSoundSeeker((seconds) => run(`player.currentTime = ${seconds};`));
    return () => setSoundSeeker(null);
  }, [run]);
  const onMessage = useCallback(
    (event: WebViewMessageEvent) => {
      const news = readNews(event.nativeEvent.data);
      if (news !== null) noteSoundNews(start, news);
    },
    [start],
  );
  return (
    <View
      style={styles.unseen}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <WebView
        ref={web}
        source={source}
        originWhitelist={['*']}
        javaScriptEnabled
        allowsInlineMediaPlayback
        mediaPlaybackRequiresUserAction={false}
        onMessage={onMessage}
        onError={() => noteSoundNews(start, { type: 'failed' })}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  // One point, not none: a web view without a size may not load.
  unseen: { position: 'absolute', width: 1, height: 1, opacity: 0 },
});
