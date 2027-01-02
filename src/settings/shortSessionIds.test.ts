import AsyncStorage from '@react-native-async-storage/async-storage';
import { shortSessionId } from '../sessions/shortSessionId';
import { defaultSettings, useSettingsStore } from './store';

declare const test: (name: string, body: () => void | Promise<void>) => void;
declare const expect: (value: unknown) => { toBe(expected: unknown): void };

test('no text or speech for disabled and provisional IDs; protected IDs are masked before spelling', () => {
  const mask = (text: string) => (text === 'G4k2p' ? '•••' : text);
  expect(shortSessionId('G4k2p', false, mask)).toBe(null);
  for (const id of ['', 'G4k2', 'G4k2p.M12', 'g4k2p', 'G4K2p', 'G4k2pa', 'Gk222', 'S1a:P4abc:G4k2p']) {
    expect(shortSessionId(id, true, mask)).toBe(null);
  }
  const hidden = shortSessionId('G4k2p', true, mask);
  expect(hidden?.text).toBe('•••');
  expect(hidden?.spoken).toBe('•••');
  const shown = shortSessionId('G0a15', true, mask);
  expect(shown?.text).toBe('G0a15');
  expect(shown?.spoken).toBe('G 0 a 1 5');
});

test('short IDs start off on older phones and survive a restart independently of last active times', async () => {
  const before = useSettingsStore.getState();
  const { getItem, setItem } = AsyncStorage;
  let saved = JSON.stringify({ sessionsShowLastActive: false });
  const restart = async () => {
    useSettingsStore.setState({ settings: defaultSettings(), hydrated: false });
    await useSettingsStore.getState().hydrate();
    return useSettingsStore.getState().settings;
  };
  try {
    AsyncStorage.getItem = async () => saved;
    expect((await restart()).sessionsShowShortIds).toBe(false);
    for (const enabled of [true, false]) {
      // Settings writes are queued. Restart only once this change has reached storage.
      const written = new Promise<string>((resolve) => {
        AsyncStorage.setItem = async (key, value) => {
          if (key === 'settings.v1') resolve(value);
        };
      });
      before.setSetting('sessionsShowShortIds', enabled);
      saved = await written;
      const restored = await restart();
      expect(restored.sessionsShowShortIds).toBe(enabled);
      expect(restored.sessionsShowLastActive).toBe(false);
    }
    saved = JSON.stringify({ sessionsShowShortIds: 'true' });
    expect((await restart()).sessionsShowShortIds).toBe(false);
  } finally {
    AsyncStorage.getItem = getItem;
    AsyncStorage.setItem = setItem;
    useSettingsStore.setState(before);
  }
});
