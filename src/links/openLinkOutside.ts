import AsyncStorage from '@react-native-async-storage/async-storage';
import { Linking } from 'react-native';

import { parseSlackLink, readSlackMemory, rememberSlackLink, slackAppAddress } from './slackLink';

const STORAGE_KEY = 'links.slack.v1';

/** The address the Slack app opens `url` by; `null` for any other link, and for a workspace whose ID is not known. */
async function slackAddressOf(url: string): Promise<string | null> {
  const link = parseSlackLink(url);
  if (link === null) return null;
  const before = readSlackMemory(await AsyncStorage.getItem(STORAGE_KEY).catch(() => null));
  const memory = rememberSlackLink(before, link);
  if (memory !== before) void AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(memory)).catch(() => undefined);
  return slackAppAddress(memory, link);
}

/**
 * Opens a tapped internet link outside Ghostex: a Slack message, thread or channel in the Slack app, anything else in
 * the phone's browser. Rejects when the phone can't open it.
 *
 * CDXC:Browser 2027-01-01 WHY:
 * Whether the Slack app is installed can only be asked with an entry in the app's native manifest, which would cut
 * installed phones off from over-the-air updates. So its address is tried, and the link opens as before when the phone
 * refuses it.
 */
export async function openLinkOutside(url: string): Promise<void> {
  const address = await slackAddressOf(url);
  if (address !== null) {
    try {
      await Linking.openURL(address);
      return;
    } catch {
      // No Slack app here.
    }
  }
  await Linking.openURL(url);
}
