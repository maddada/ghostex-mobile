/**
 * The iPhone's Expo push token, for a computer whose Ghostex cannot send through Apple yet (its endpoint does not list
 * `pushRelayAlerts`). The iPhone app does not link `expo-notifications`, so this asks Expo's push service itself, with
 * the request that package makes (`getExpoPushTokenAsync` in `expo-notifications`): Apple's device token in exchange
 * for an Expo push token that delivers to it. Once every computer sends through Apple nothing asks for it.
 *
 * CDXC:Notifications 2026-12-26 WHY: the App Store updates the app by itself, but not the computers. An app that asked
 * an older computer to drop its Expo registration got no alerts from it while closed until somebody updated that
 * computer, so such a computer keeps an Expo registration, readable by Expo as before.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Application from 'expo-application';
import Constants from 'expo-constants';

import { randomUuid } from '../chat/rust/host-records';
import type { PushAddress } from './pushToken';

const EXPO_TOKEN_URL = 'https://exp.host/--/api/v2/push/getExpoPushToken';
const REQUEST_TIMEOUT_MS = 15_000;
/** This installation's id at Expo's push service: random, made once, so a repeated request names the same phone. */
const INSTALLATION_KEY = 'ghostex.expoPushInstallation';

async function installationId(): Promise<string> {
  const stored = await AsyncStorage.getItem(INSTALLATION_KEY);
  if (stored !== null && stored.length > 0) return stored;
  const made = randomUuid();
  await AsyncStorage.setItem(INSTALLATION_KEY, made);
  return made;
}

/** The Expo push token that delivers to Apple's device token `apple`; rejects when Expo gives none. */
export async function obtainExpoPushToken(apple: PushAddress): Promise<PushAddress> {
  const projectId: unknown = Constants.easConfig?.projectId ?? Constants.expoConfig?.extra?.eas?.projectId;
  if (typeof projectId !== 'string' || projectId.length === 0) throw new Error('This build has no push project');
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(EXPO_TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        type: 'apns',
        deviceId: await installationId(),
        development: apple.environment === 'sandbox',
        appId: Application.applicationId,
        deviceToken: apple.token,
        projectId,
      }),
      signal: abort.signal,
    });
    // The words `tokenFetchFailure` reads the status from; Expo's own answer can quote the token and stays out.
    if (!response.ok) throw new Error(`expected an OK response, received: ${response.status}`);
    // Read as unknown data: only a string in this place is taken, and `pushToken.ts` checks its form.
    const answer = (await response.json()) as { data?: { expoPushToken?: unknown } } | null;
    const token = answer?.data?.expoPushToken;
    if (typeof token !== 'string') throw new Error('Expo named no push token');
    return { token, environment: null };
  } finally {
    clearTimeout(timer);
  }
}
