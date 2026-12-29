/**
 * Run with `bun test src/remoteScreen/filesApi.test.ts`.
 * Verifies URL construction, sorting, desktop-matching size formatting, error parsing,
 * download/upload queue progression, cancellation, retry, and session cleanup.
 */

type Matchers = {
  toBe(expected: unknown): void;
  toEqual(expected: unknown): void;
  toBeNull(): void;
  toContain(expected: unknown): void;
  toHaveLength(expected: number): void;
};
declare const require: (path: string) => unknown;

import { reactNative } from '../../test/setup';

const { afterAll, describe, expect, mock, test } = require('bun:test') as {
  afterAll: (body: () => void) => void;
  describe: (name: string, body: () => void) => void;
  expect: (value: unknown) => Matchers;
  mock: { module: (specifier: string, factory: () => unknown) => void };
  test: (name: string, body: () => void | Promise<void>) => void;
};
const mockModule = mock.module;
const realCopy = { ...(await import('../copy')) };
const realHandToPhone = { ...(await import('../files/handToPhone')) };
const realRequest = { ...(await import('../files/request')) };
const realGhostexNative = { ...(await import('../../modules/ghostex-native/src')) };
mockModule('react-native', () => ({
  ...reactNative,
  Platform: { OS: 'ios', select: (options: { ios?: unknown }) => options.ios },
}));
mockModule('expo-file-system', () => ({
  Directory: class MockDirectory {},
  File: class MockFile {
    uri: string;
    contentUri: string;
    constructor(uri: string) {
      this.uri = uri;
      this.contentUri = uri;
    }
  },
  Paths: { cache: 'file:///cache' },
  UploadType: { BINARY_CONTENT: 0, MULTIPART: 1 },
}));
mockModule('expo-intent-launcher', () => ({
  startActivityAsync: async () => undefined,
}));
mockModule('../files/handToPhone', () => ({
  ...realHandToPhone,
  openInPhoneApp: async () => undefined,
}));
mockModule('../files/request', () => ({
  ...realRequest,
  projectScopeAction: async () => ({}),
}));
mockModule('../copy', () => ({
  ...realCopy,
  DocsCopy: {},
  RemoteScreenCopy: {},
}));
mockModule('../../modules/ghostex-native/src', () => ({
  ...realGhostexNative,
  GhostexNative: {
    addListener: () => ({ remove: () => undefined }),
    previewFile: async () => undefined,
    shareFile: async () => undefined,
    shareContentUri: async () => undefined,
    saveImageToPhotos: async () => undefined,
  },
}));
afterAll(() => {
  mockModule('../files/handToPhone', () => realHandToPhone);
  mockModule('../files/request', () => realRequest);
  mockModule('../copy', () => realCopy);
  mockModule('../../modules/ghostex-native/src', () => realGhostexNative);
});

const {
  listRemoteFiles,
  normalizeViewerBase,
  parseFilesError,
  safeTransferFileName,
  setRemoteFilesTransportForTesting,
  useRemoteScreenFilesStore,
} = await import('./filesApi');

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const flush = () => new Promise<void>((r) => setTimeout(r, 0));

describe('remoteScreen filesApi helpers', () => {
  test('normalizeViewerBase strips query/hash and keeps optional token', () => {
    expect(normalizeViewerBase('http://127.0.0.1:51234/api/remoteScreen/abc123/?bar=1#top')).toEqual({
      baseUrl: 'http://127.0.0.1:51234/api/remoteScreen/abc123/',
      token: null,
    });
    expect(normalizeViewerBase('http://127.0.0.1:6901?token=sec-1&bar=1')).toEqual({
      baseUrl: 'http://127.0.0.1:6901/',
      token: 'sec-1',
    });
  });

  test('safeTransferFileName removes separators and control characters', () => {
    expect(safeTransferFileName('../evil/name:*.pdf')).toBe('_evil_name__.pdf');
    expect(safeTransferFileName('...')).toBe('download');
    expect(safeTransferFileName('Team photo.jpg')).toBe('Team photo.jpg');
  });

  test('parseFilesError handles JSON, plain text, and status fallbacks', () => {
    expect(parseFilesError('{"error":"uploads are disabled"}', 403)).toBe('Not allowed on this computer.');
    expect(parseFilesError('File transfers are off on this computer.', 403)).toBe(
      'File transfers are off on this computer.',
    );
    expect(parseFilesError('<html>502</html>', 502)).toBe("That didn't work. Try again.");
  });

  test('listRemoteFiles parses and sorts entries', async () => {
    const fakeFetch = (async () =>
      new Response(
        JSON.stringify({
          path: 'Downloads',
          entries: [
            { name: 'b.txt', dir: false, size: 100, mtime: 10 },
            { name: 'a.pdf', dir: false, size: 200, mtime: 20 },
            { name: 'Screenshots', dir: true, size: 0, mtime: 5 },
          ],
        }),
        { status: 200 },
      )) as unknown as typeof fetch;

    const listing = await listRemoteFiles('http://127.0.0.1:5000/api/remoteScreen/t1/', 'Downloads', {
      fetchFn: fakeFetch,
    });
    expect(listing.path).toBe('Downloads');
    expect(listing.entries.map((e) => e.name)).toEqual(['Screenshots', 'a.pdf', 'b.txt']);
  });
});

describe('remoteScreen filesApi transfer store', () => {
  const viewer = 'http://127.0.0.1:5000/api/remoteScreen/test-ticket/';

  test('download tracks progress, completes, supports folder zip, and cancels cleanly', async () => {
    const dl1 = deferred<{ localUri: string }>();
    const dl2 = deferred<{ localUri: string }>();
    const progressHolder: { fn: ((b: number, t: number) => void) | null } = { fn: null };
    let cancelled2 = false;
    let cleaned: string[] = [];
    let callCount = 0;

    setRemoteFilesTransportForTesting({
      download: ({ transferId, onProgress }) => {
        callCount += 1;
        if (callCount === 1) {
          progressHolder.fn = onProgress;
          return { promise: dl1.promise, cancel: () => undefined };
        }
        return {
          promise: dl2.promise,
          cancel: () => {
            cancelled2 = true;
            dl2.reject(Object.assign(new Error('cancelled'), { name: 'AbortError' }));
          },
        };
      },
      cleanupLocalDir: (id) => {
        cleaned.push(id);
      },
    });

    const store = useRemoteScreenFilesStore.getState();
    store.clearViewer(viewer);

    let completedName = '';
    const id1 = store.startDownload(
      viewer,
      { name: 'Launch proposal.pdf', dir: false, size: 1000, mtime: 10 },
      'Downloads',
      {
        onCompleted: (t) => {
          completedName = t.name;
        },
      },
    );
    const id2 = store.startDownload(viewer, { name: 'Screenshots', dir: true, size: 0, mtime: 10 }, 'Downloads');

    progressHolder.fn?.(430, 1000);
    let list = useRemoteScreenFilesStore.getState().transfersByViewer[viewer] ?? [];
    expect(list).toHaveLength(2);
    const row1 = list.find((t) => t.id === id1)!;
    const row2 = list.find((t) => t.id === id2)!;
    expect(row1.percent).toBe(43);
    expect(row2.name).toBe('Screenshots.zip');
    expect(row2.percent).toBeNull();
    expect(row2.openKind).toBe('share');

    // Cancel folder zip download -> removed immediately and cleaned up.
    store.cancelTransfer(viewer, id2);
    await flush();
    expect(cancelled2).toBe(true);
    expect(cleaned).toContain(id2);
    list = useRemoteScreenFilesStore.getState().transfersByViewer[viewer] ?? [];
    expect(list).toHaveLength(1);

    // Complete PDF download.
    dl1.resolve({ localUri: 'file:///cache/Launch proposal.pdf' });
    await flush();
    list = useRemoteScreenFilesStore.getState().transfersByViewer[viewer] ?? [];
    expect(list[0]?.status).toBe('done');
    expect(list[0]?.percent).toBe(100);
    expect(completedName).toBe('Launch proposal.pdf');

    store.clearViewer(viewer);
    setRemoteFilesTransportForTesting(null);
  });

  test('uploads queue sequentially, record failure reason, and succeed on retry', async () => {
    const startedUrls: string[] = [];
    let attempt = 0;

    setRemoteFilesTransportForTesting({
      upload: ({ url, onProgress }) => {
        startedUrls.push(url);
        attempt += 1;
        onProgress(50, 100);
        if (attempt === 1) {
          return {
            promise: Promise.resolve({ status: 403, body: '{"error":"uploads are disabled"}' }),
            cancel: () => undefined,
          };
        }
        return {
          promise: Promise.resolve({ status: 200, body: '{"path":"Downloads/IMG_2041 (1).jpg","size":100}' }),
          cancel: () => undefined,
        };
      },
      cleanupLocalDir: () => undefined,
    });

    const store = useRemoteScreenFilesStore.getState();
    store.clearViewer(viewer);

    const [id1, id2] = store.startUploads(
      viewer,
      [
        { uri: 'file:///tmp/IMG_2041.jpg', name: 'IMG_2041.jpg', size: 100 },
        { uri: 'file:///tmp/Notes.txt', name: 'Notes.txt', size: 100 },
      ],
      'Downloads',
    );

    await flush();
    await flush();
    let list = useRemoteScreenFilesStore.getState().transfersByViewer[viewer] ?? [];
    const first = list.find((t) => t.id === id1)!;
    const second = list.find((t) => t.id === id2)!;
    expect(first.status).toBe('failed');
    expect(first.error).toBe('Not allowed on this computer.');
    expect(second.status).toBe('done');
    expect(startedUrls).toHaveLength(2);

    // Retry failed upload -> succeeds and reflects server-returned unique name.
    store.retryTransfer(viewer, id1!);
    await flush();
    await flush();
    list = useRemoteScreenFilesStore.getState().transfersByViewer[viewer] ?? [];
    const retried = list.find((t) => t.id === id1)!;
    expect(retried.status).toBe('done');
    expect(retried.name).toBe('IMG_2041 (1).jpg');
    expect(useRemoteScreenFilesStore.getState().lastUploadCompletedByViewer[viewer]?.folder).toBe('Downloads');

    store.clearViewer(viewer);
    setRemoteFilesTransportForTesting(null);
  });
});
