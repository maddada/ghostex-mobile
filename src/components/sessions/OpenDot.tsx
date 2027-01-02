import { View } from 'react-native';

import { ds, useSidebarInk } from './rows';

/** The desktop's 4, by the list's scale. */
export const OPEN_DOT_SIZE = ds(4);

/**
 * The dot at the left of a row whose chat is open on the computer and not the one in front here. It lies over the row's
 * empty edge and moves nothing in it.
 *
 * CDXC:Mobile 2027-01-02 DECISION:
 * User: "please never show the dot that indicates that a session is shown in the panes of flow next to the project icon itself". Keep the dot on session rows only.
 * User: "in the desktop we now have a very tiny dot to the left of the agent icon that appears when that session is open basically. So we need the same thing on the Phone app". Its size, place and colour are the desktop's (`open_dot` in apps/desktop/src/app/native_sidebar/open_in_flow.rs).
 */
export function OpenDot({ left, middle }: { left: number; middle: number }) {
  const ink = useSidebarInk();
  return (
    <View
      accessible
      accessibilityLabel="Open on your computer"
      pointerEvents="none"
      style={{
        position: 'absolute',
        left,
        top: middle - OPEN_DOT_SIZE / 2,
        width: OPEN_DOT_SIZE,
        height: OPEN_DOT_SIZE,
        borderRadius: OPEN_DOT_SIZE / 2,
        backgroundColor: ink.light ? '#000000' : '#FFFFFF',
        opacity: 0.42,
      }}
    />
  );
}
