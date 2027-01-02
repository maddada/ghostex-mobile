import AsyncStorage from '@react-native-async-storage/async-storage';
import { clearStartupStorageCache, preloadStartupStorage } from '../app/startupStorage';
import { toastGone, toastStack } from '../components/common/toastStore';
import { currentLanguage, setLanguage } from '../i18n';
import { useSettingsStore } from './store';

declare const test: (name: string, body: () => Promise<void>) => void;
declare const expect: (value: unknown) => { toEqual(expected: unknown): void };

const slots = ['attach', 'filesLinks', 'sideChat', 'rename', 'files', 'changes', 'newTerminal', 'searchConversation'];
const pad = ['up', 'up', 'up', 'left', 'enter', 'right', 'tab', 'down', 'esc'];

async function withStorage(check: (load: (text: string | null, preload?: boolean) => Promise<void>) => Promise<void>) {
  const before = useSettingsStore.getState();
  const language = currentLanguage();
  const { getItem, setItem, multiGet } = AsyncStorage;
  const notices = new Set(toastStack().map((entry) => entry.notice.id));
  try {
    await check(async (text, preload = false) => {
      clearStartupStorageCache();
      useSettingsStore.setState({ hydrated: false });
      AsyncStorage.getItem = async (key) => (key === 'settings.v1' && !preload ? text : null);
      if (preload) {
        AsyncStorage.multiGet = async (keys) => keys.map((key) => [key, text] as const);
        await preloadStartupStorage(['settings.v1']);
      }
      await useSettingsStore.getState().hydrate();
    });
  } finally {
    clearStartupStorageCache();
    Object.assign(AsyncStorage, { getItem, setItem, multiGet });
    useSettingsStore.setState(before, true);
    setLanguage(language);
    for (const { notice } of toastStack()) if (!notices.has(notice.id)) toastGone(notice.id);
  }
}

test('old settings and broken menu data leave the command pad alone', () =>
  withStorage(async (load) => {
    for (const chatMenuTiles of [
      undefined,
      null,
      false,
      'rename',
      { slots },
      [],
      slots.slice(1),
      [...slots, 'skills'],
      [...slots.slice(1), 'rename'],
      [...slots.slice(1), ''],
      [...slots.slice(1), '  '],
      [...slots.slice(1), 3],
    ]) {
      await load(JSON.stringify({ chatMenuTiles, commandPadKeys: pad }));
      const { settings } = useSettingsStore.getState();
      expect(settings.commandPadKeys).toEqual(pad);
      expect(settings.chatMenuTiles).toEqual(undefined);
    }
    await load('{');
    expect(useSettingsStore.getState().settings.chatMenuTiles).toEqual(undefined);
  }));

test('startup and direct reads keep a removed function in its own place until replaced', () =>
  withStorage(async (load) => {
    const saved = ['retiredAction', ...slots.slice(1)];
    for (const preload of [true, false]) {
      await load(JSON.stringify({ chatMenuTiles: saved }), preload);
      expect(useSettingsStore.getState().settings.chatMenuTiles).toEqual(saved);
    }
  }));

test('a later pad edit keeps the menu, and a reset cannot be undone by a slower earlier save', () =>
  withStorage(async (load) => {
    await load(null);
    const { setSetting } = useSettingsStore.getState();
    let stored: string | null = null;
    let release = () => {};
    let held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let first = true;
    AsyncStorage.setItem = async (key, value) => {
      if (key !== 'settings.v1') return;
      if (first) {
        first = false;
        await held;
      }
      stored = value;
    };
    setSetting('chatMenuTiles', slots);
    setSetting('commandPadKeys', pad);
    await Promise.resolve();
    release();
    await new Promise((resolve) => setTimeout(resolve, 0)); // Lets the held save and the next one finish.
    await load(stored);
    expect(useSettingsStore.getState().settings.commandPadKeys).toEqual(pad);
    expect(useSettingsStore.getState().settings.chatMenuTiles).toEqual(slots);
    first = true;
    held = new Promise<void>((resolve) => {
      release = resolve;
    });
    setSetting('chatMenuTiles', [...slots].reverse());
    setSetting('chatMenuTiles', undefined);
    await Promise.resolve();
    release();
    await new Promise((resolve) => setTimeout(resolve, 0)); // Lets the held save and the next one finish.
    await load(stored);
    expect(useSettingsStore.getState().settings.chatMenuTiles).toEqual(undefined);
    expect(useSettingsStore.getState().settings.commandPadKeys).toEqual(pad);
  }));

test('failed assignment and reset each warn immediately without rolling back the visible choice', () =>
  withStorage(async (load) => {
    await load(null);
    AsyncStorage.setItem = async (key) => {
      if (key === 'settings.v1') throw new Error('Storage full');
    };
    for (const choice of [slots, undefined]) {
      useSettingsStore.getState().setSetting('chatMenuTiles', choice);
      expect(useSettingsStore.getState().settings.chatMenuTiles).toEqual(choice);
      await new Promise((resolve) => setTimeout(resolve, 0)); // Lets the failed save show its warning.
      const warning = toastStack().at(-1)?.notice;
      expect(warning?.error).toEqual(true);
      expect(warning?.announce).toEqual(true);
      expect(warning?.message.toLowerCase().includes('save')).toEqual(true);
      if (warning !== undefined) toastGone(warning.id);
    }
  }));
