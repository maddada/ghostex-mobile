/**
 * The Summary view's shut replies: an older reply of the agent as one "Agent reply" line that opens
 * onto the reply, in the reply's own place. The core names the replies (`document.replyFolds`,
 * gx-chat-core `transcript/reply_folds.rs`, where the user's decision is), and every other row is
 * the one Normal draws, so switching the view moves nothing at the end of the chat. Desktop
 * `native_chat/reply_folds.rs`.
 */

import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { View } from 'react-native';

import type { ChatDocument, ProjectedMessage } from '../../rust/document';
import { chatTextSheet } from './chatText';
import { useNativeChatUi } from './context';
import { DisclosureHeading } from './Disclosure';
import { FoldInside, useDisclosure } from './state';

/** The space between an opened line and its reply (desktop `LINE_GAP`). */
const LINE_GAP = 4;

type ReplyFoldRows = {
  /** Rows before this one draw their page cards small (`collapsePageCards`). */
  until: number;
  /** The message ids of the replies drawn shut. */
  shut: ReadonlySet<string>;
};

const NO_FOLDS: ReplyFoldRows = { until: 0, shut: new Set() };

/** The main transcript's shut replies; none outside the Summary view and in the subagent viewer. */
const ReplyFoldsContext = createContext<ReplyFoldRows>(NO_FOLDS);

/** Whether this row's page cards draw small: only above the newest reply, which looks as in Normal. */
const SmallPageCardsContext = createContext(true);
export const SmallPageCardsProvider = SmallPageCardsContext.Provider;
export function useSmallPageCards(): boolean {
  return useContext(SmallPageCardsContext);
}

export function ReplyFoldsProvider({
  folds,
  children,
}: {
  folds: ChatDocument['replyFolds'] | undefined;
  children: ReactNode;
}) {
  // The document is parsed afresh per frame, so the value is keyed by its content.
  const signature = folds === undefined || folds === null ? '' : JSON.stringify(folds);
  const value = useMemo<ReplyFoldRows>(
    () => (folds === undefined || folds === null ? NO_FOLDS : { until: folds.until, shut: new Set(folds.replies ?? []) }),
    [signature], // eslint-disable-line react-hooks/exhaustive-deps
  );
  return <ReplyFoldsContext.Provider value={value}>{children}</ReplyFoldsContext.Provider>;
}

/** Whether row `index` stands above the newest reply. */
export function useAboveNewestReply(index: number): boolean {
  return index < useContext(ReplyFoldsContext).until;
}

/** An agent message; a shut reply is its line, and the reply under it while it is open. */
export function FoldedReply({ message, children }: { message: ProjectedMessage; children: ReactNode }) {
  const shut = useContext(ReplyFoldsContext).shut.has(message.id);
  return shut ? <ReplyLine id={message.id}>{children}</ReplyLine> : children;
}

function ReplyLine({ id, children }: { id: string; children: ReactNode }) {
  const { disclosures } = useNativeChatUi();
  const key = `reply:${id}`;
  const [open, toggle] = useDisclosure(disclosures, key, false);
  return (
    <View style={styles.column}>
      <DisclosureHeading label="Agent reply" open={open} onToggle={toggle} />
      {open ? <FoldInside foldKey={key}>{children}</FoldInside> : null}
    </View>
  );
}

const styles = chatTextSheet({
  column: { gap: LINE_GAP, minWidth: 0 },
});
