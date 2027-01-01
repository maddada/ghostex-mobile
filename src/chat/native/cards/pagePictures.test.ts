/**
 * Run with `bun test src/chat/native/cards/pagePictures.test.ts`: which pictures of a Live page a tap
 * hands to the phone's viewer (`pageSheetScript.ts` `PAGE_SCRIPT`), and which of them the app takes
 * (`readPageMessage`).
 */

import vm from 'node:vm';

import { PAGE_SCRIPT, readPageMessage } from './pageSheetScript';

type Matchers = { toBe(expected: unknown): void; toEqual(expected: unknown): void; toBeNull(): void };
declare const describe: (name: string, body: () => void) => void;
declare const test: (name: string, body: () => void) => void;
declare const expect: (value: unknown) => Matchers;

const TOKEN = '0123456789abcdef0123456789abcdef';
const read = (srcs: string[], index = 0) => {
  const message = readPageMessage(
    JSON.stringify({ type: 'images', index, images: srcs.map((src) => ({ src, name: 'image.jpg' })) }),
  );
  return message?.type === 'images' ? message : null;
};

describe('the pictures of a Live page', () => {
  test('a picture kept beside the page is loaded by its address', () => {
    const src = `http://127.0.0.1:40123/visual/video/${TOKEN}/stream`;
    expect(read([src])?.images).toEqual([{ transport: 'url', url: src, fileName: 'image.jpg' }]);
  });

  test('no other http address is taken, and the tapped picture stays the tapped one', () => {
    const kept = `http://localhost:40123/visual/video/${TOKEN}/stream`;
    const others = [
      `http://192.168.1.4:40123/visual/video/${TOKEN}/stream`,
      'http://127.0.0.1:40123/api/readSettings',
      `http://127.0.0.1:40123/visual/video/${TOKEN}/stream?x=1`,
      `http://127.0.0.1@example.com/visual/video/${TOKEN}/stream`,
    ];
    for (const other of others) expect(read([other])).toBeNull();
    const both = read([others[0], 'data:image/png;base64,AA==', kept], 2);
    expect(both?.index).toBe(1);
    expect(both?.images.map((image) => image.url)).toEqual(['data:image/png;base64,AA==', kept]);
  });

  test('a tap hands over the pictures themselves, also those that still wait behind their preview', () => {
    const kept = `/visual/video/${TOKEN}/stream`;
    const small = 'data:image/jpeg;base64,AA==';
    const posted = tap(
      [
        { src: small, 'data-gx-full': kept, 'data-gx-kind': 'webp' },
        { src: small, 'data-gx-full': kept },
        { src: small, 'data-gx-full': 'https://example.com/other.png' },
        { src: '', naturalWidth: '0' },
      ],
      1,
    );
    const message = readPageMessage(JSON.stringify(posted));
    expect(message?.type === 'images' ? message : null).toEqual({
      type: 'images',
      index: 1,
      images: [
        { transport: 'url', url: `http://127.0.0.1:40123${kept}`, fileName: 'image.webp' },
        { transport: 'url', url: `http://127.0.0.1:40123${kept}`, fileName: 'image.png' },
        { transport: 'data', url: small, fileName: 'image.jpg' },
      ],
    });
  });

  test('a picture shown at the phone’s size opens as the whole one', () => {
    const assets = `/visual/${TOKEN}/asset/${TOKEN}`;
    const kept = `/visual/video/${TOKEN}/stream`;
    const posted = tap([assets, kept].map((full) => ({ src: `http://127.0.0.1:40123${full}?w=1080`, 'data-gx-full': full })), 0);
    const message = readPageMessage(JSON.stringify(posted));
    expect(message?.type === 'images' ? message.images.map((image) => image.url) : null).toEqual([
      `http://127.0.0.1:40123${assets}`,
      `http://127.0.0.1:40123${kept}`,
    ]);
  });
});

/** Runs the page's script over `pictures` (their attributes) and taps the one at `at`; answers what it sent. */
function tap(pictures: Record<string, string>[], at: number): unknown {
  class HTMLImageElement {
    isConnected = true;
    complete = true;
    style = {};
    constructor(readonly attributes: Record<string, string>) {}
    get src() {
      return this.attributes.src ?? '';
    }
    get naturalWidth() {
      return Number(this.attributes.naturalWidth ?? 40);
    }
    getAttribute(name: string) {
      return this.attributes[name] ?? null;
    }
    closest() {
      return null;
    }
    getBoundingClientRect() {
      return { width: 320, height: 200 };
    }
  }
  const images = pictures.map((attributes) => new HTMLImageElement(attributes));
  const clicks: ((event: unknown) => void)[] = [];
  let sent: unknown = null;
  const nothing = () => undefined;
  const page: Record<string, unknown> = {
    HTMLImageElement,
    URL,
    Event: class {},
    location: { pathname: '/', href: 'http://127.0.0.1:40123/' },
    navigator: {},
    setTimeout: nothing,
    clearTimeout: nothing,
    addEventListener: nothing,
    dispatchEvent: nothing,
    document: {
      baseURI: `http://127.0.0.1:40123/visual/${TOKEN}`,
      readyState: 'complete',
      documentElement: {},
      images,
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: (kind: string, heard: (event: unknown) => void) => {
        if (kind === 'click') clicks.push(heard);
      },
    },
    ReactNativeWebView: {
      postMessage: (raw: string) => {
        const message = JSON.parse(raw);
        if (message.type === 'images') sent = message;
      },
    },
  };
  page.window = page;
  page.top = page;
  vm.runInContext(PAGE_SCRIPT, vm.createContext(page));
  for (const heard of clicks) heard({ target: images[at], button: 0, preventDefault: nothing });
  return sent;
}
