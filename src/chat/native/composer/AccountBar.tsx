/**
 * The account button before the model pill: the agent's logo with a thin bar under it, filled by the account's tightest
 * limit (`optionLabels.accountBar`). A tap opens Switch Account.
 *
 * CDXC:AgentProviders 2026-12-30 SEE-ALSO: the user's decisions: the bar under the logo, percent used, always, yellow
 * from 80%, red from 90% in packages/gx-chat-core/src/menus/account_bar.rs; the permission modes' faint yellow and red in
 * the desktop's drawing, apps/desktop/src/app/native_chat/account_bar.rs.
 */

import type { ReactNode } from 'react';
import { Pressable, View } from 'react-native';

import { LETTERED_LOGO_SIZE } from '../../../components/common/LetteredMark';
import type { ChatDocument } from '../../rust/document';
import { themedStyles, useTranscriptTheme } from '../transcript/theme';
import { isTrue, num, obj, str, type JsonRecord } from './json';

/** The button's padding beside the logo, which its pressed fill covers. */
export const ACCOUNT_BUTTON_PADDING = 6;
const BAR_WIDTH = 22;
const BAR_HEIGHT = 2.5;

/**
 * The bar's facts for a chat of an agent with accounts, whose logo has the button's room from the start (so nothing
 * moves when the accounts and their usage arrive later), or null.
 */
export function accountBarOf(document: ChatDocument): JsonRecord | null {
  const labels = obj(document.optionLabels);
  if (!isTrue(labels, 'showModel') || str(labels, 'agentIcon').length === 0) return null;
  return obj(labels?.accountBar);
}

export function AccountButton({
  bar,
  color,
  signInNote,
  mark,
  onPress,
}: {
  bar: JsonRecord;
  /** The filled part's colour. */
  color: string;
  /** Why sending won't work, while the account is signed out. */
  signInNote: string;
  /** The logo with the account's letters. */
  mark: ReactNode;
  onPress: () => void;
}) {
  const styles = useStyles();
  const P = useTranscriptTheme();
  const percent = Math.min(100, Math.max(0, num(bar, 'percent') ?? 0));
  // A start of a percent is still a dot, so a little use never looks like none.
  const used = percent > 0 ? Math.max(BAR_HEIGHT, (percent / 100) * BAR_WIDTH) : 0;
  const title = str(bar, 'title') || 'Accounts';
  const detail = signInNote || str(bar, 'label');
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={detail.length > 0 ? `${title}, ${detail}` : title}
      hitSlop={{ top: 8, bottom: 8, left: 8, right: 2 }}
      onPress={onPress}
      style={({ pressed }) => [styles.button, pressed ? styles.pressed : null]}
    >
      <View>{mark}</View>
      {isTrue(bar, 'known') ? (
        <View style={styles.track}>
          <View style={[styles.used, { width: used, backgroundColor: color }]} />
        </View>
      ) : null}
    </Pressable>
  );
}

const useStyles = themedStyles((P) => ({
  button: {
    width: LETTERED_LOGO_SIZE + 2 * ACCOUNT_BUTTON_PADDING,
    height: 30,
    borderRadius: 8,
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: { backgroundColor: P.border },
  /** Under the logo, which stays in the middle of the row. */
  track: {
    position: 'absolute',
    bottom: 2,
    left: (LETTERED_LOGO_SIZE + 2 * ACCOUNT_BUTTON_PADDING - BAR_WIDTH) / 2,
    width: BAR_WIDTH,
    height: BAR_HEIGHT,
    borderRadius: BAR_HEIGHT / 2,
    backgroundColor: P.meterTrack,
  },
  used: { height: BAR_HEIGHT, borderRadius: BAR_HEIGHT / 2 },
}));
