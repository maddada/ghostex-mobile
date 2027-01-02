/**
 * One tab's chat on the Terminal screen, the selected tab's or one kept beside it (`chat/native/WarmChats.tsx`). What a
 * chat looks like is the same for both, so that selecting a tab moves nothing in its chat; only what it may do differs.
 *
 * Memoized, and given props that keep their identity while nothing in them changed: the screen draws itself a few times
 * per tab change, and a chat only when something of it changed.
 */

import { memo, useMemo, type ComponentProps } from 'react';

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
    state.inventoriesByMachineId[machine.id]?.summary?.sessions.find((entry) => entry.sessionId === sessionId),
  );
  const sessionLinks = session?.links;
  const showSuggested = showSuggestedSessionLinks(session);
  const links = useMemo(
    () => ({ links: sessionLinks, showSuggested, onOpen: onOpenLinks }),
    [sessionLinks, showSuggested, onOpenLinks],
  );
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
