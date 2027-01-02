import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationOptions, NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useCallback, useLayoutEffect } from 'react';
import { Platform, StatusBar } from 'react-native';

import type { RootStackParamList } from '../navigation/types';

/**
 * The navigation options that give an iPhone screen its status bar ink; nothing on Android, where `StatusBar` does it.
 *
 * CDXC:Theming 2026-12-28 WHY: Apps built with the iOS 27 SDK can only set the status bar per view controller, so
 * Expo's template turns `UIViewControllerBasedStatusBarAppearance` on from 58.0.30. iOS then asks react-native-screens'
 * topmost screen, which knows nothing of React Native's `StatusBar` and answers with the phone's own light or dark
 * setting unless the screen carries `statusBarStyle`.
 */
export function iosScreenStatusBar(light: boolean, hidden = false): NativeStackNavigationOptions {
  if (Platform.OS !== 'ios') return {};
  return { statusBarStyle: light ? 'dark' : 'light', statusBarHidden: hidden };
}

/**
 * Dark status bar text over a light screen while the calling screen is focused; leaving it gives the light text back
 * that the app's fixed dark screens draw under (App.tsx's root `StatusBar`). A screen painted from the theme colours
 * calls this with whether its top edge is light.
 *
 * CDXC:Theming WHY: With the light colours the screens can be light, and the app no longer forces the
 * dark interface style (app.json), so the status bar ink follows the screen beneath it.
 *
 * CDXC:Theming WHY: The focused screen's ink is an entry on React Native's status bar stack, pushed on focus
 * and popped on blur. The earlier imperative `setStatusBarStyle` only set a default, so on the first mount of a light
 * screen the root `StatusBar style="light"` entry was merged in after it and won. A later entry
 * wins the merge, and popping it leaves the root's light ink for the fixed-dark screens.
 */
export function useStatusBarStyle(light: boolean): void {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  useLayoutEffect(() => navigation.setOptions(iosScreenStatusBar(light)), [navigation, light]);
  useFocusEffect(
    useCallback(() => {
      const entry = StatusBar.pushStackEntry({ barStyle: light ? 'dark-content' : 'light-content', animated: true });
      return () => StatusBar.popStackEntry(entry);
    }, [light]),
  );
}
