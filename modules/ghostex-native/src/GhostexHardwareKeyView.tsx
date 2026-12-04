import { requireNativeView } from 'expo';
import * as React from 'react';
import { View } from 'react-native';

import type { GhostexHardwareKeyViewProps } from './GhostexNative.types';

/** Required on first use; older native binaries without this view fall back to a plain View. */
let NativeView: React.ComponentType<GhostexHardwareKeyViewProps> | null = null;
let unavailable = false;

function resolveNativeView(): React.ComponentType<GhostexHardwareKeyViewProps> | null {
  if (unavailable) return null;
  if (NativeView !== null) return NativeView;
  try {
    NativeView = requireNativeView('GhostexNative', 'GhostexHardwareKeyView');
    return NativeView;
  } catch {
    unavailable = true;
    return null;
  }
}

export default function GhostexHardwareKeyView(props: GhostexHardwareKeyViewProps) {
  const Resolved = resolveNativeView();
  if (Resolved === null) {
    const { enterSends: _enterSends, onHardwareSend: _onHardwareSend, ...viewProps } = props;
    return <View {...viewProps} />;
  }
  return <Resolved {...props} />;
}
