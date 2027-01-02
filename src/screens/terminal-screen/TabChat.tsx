/**
 * One tab's chat on the Terminal screen, the selected tab's or one kept beside it (`chat/native/WarmChats.tsx`). What a
 * chat looks like is the same for both, so that selecting a tab moves nothing in its chat; only what it may do differs.
 *
 * Memoized, and given props that keep their identity while nothing in them changed: the screen draws itself a few times
 * per tab change, and a chat only when something of it changed.
 */

import { memo, useRef, type ComponentProps } from 'react';

import type { WarmChatTarget } from '../../chat/native/WarmChats';
import { showSuggestedSessionLinks } from '../../chat/native/sessionLinks';
import SessionChatSurface from '../../demo/SessionChatSurface';
import { useInventoryStore } from '../../inventory/store';

type Surface = ComponentProps<typeof SessionChatSurface>;

const NOTHING = (): void => undefined;

export default memo(function TabChat({
  target: { machine, projectId, sessionId },
  parked,
  onOpenLinks,
  ...chat
}: {
  target: WarmChatTarget;
  parked: boolean;
  onOpenLinks: () => void;
} & Pick<Surface, 'bottomRoom' | 'air' | 'style'> &
  Partial<Surface>) {
  const session = useInventoryStore((state) =>
    parked
      ? undefined
      : state.inventoriesByMachineId[machine.id]?.summary?.sessions.find((entry) => entry.sessionId === sessionId),
  );
  const sessionLinks = session?.links;
  const showSuggested = showSuggestedSessionLinks(session);
  const linksKey = parked ? null : JSON.stringify(sessionLinks ?? null);
  const stableLinksRef = useRef<{
    key: string | null;
    showSuggested: boolean;
    onOpen: () => void;
    value: { links: typeof sessionLinks; showSuggested: boolean; onOpen: () => void };
  } | null>(null);
  let links = stableLinksRef.current?.value;
  if (
    links === undefined ||
    (!parked &&
      (stableLinksRef.current?.key !== linksKey ||
        stableLinksRef.current?.showSuggested !== showSuggested ||
        stableLinksRef.current?.onOpen !== onOpenLinks))
  ) {
    links = { links: sessionLinks, showSuggested, onOpen: onOpenLinks };
    stableLinksRef.current = { key: linksKey, showSuggested, onOpen: onOpenLinks, value: links };
  }
  return (
    <SessionChatSurface
      machine={machine}
      projectId={projectId}
      sessionId={sessionId}
      links={links}
      visible={false}
      onSwitchToTerminal={NOTHING}
      onHostAction={NOTHING}
      {...chat}
      parked={parked}
    />
  );
});
