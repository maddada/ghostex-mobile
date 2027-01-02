/**
 * Share link for a Live page from a row's menu, where the page is not open: `PageShareHost` shows the sheet at the
 * app's root, over whichever screen the row is on.
 */

import { create } from 'zustand';

import { useMachinesStore } from '../machines/store';
import { ShareLinkSheet } from './ShareLinkSheet';

type PageShare = { machineId: string; pageId: string; title: string };

const usePageShare = create<{ shared: PageShare | null; open: boolean }>(() => ({ shared: null, open: false }));

/** Opens the sheet; any menu it was picked in is gone by then. */
export function openPageShare(shared: PageShare): void {
  usePageShare.setState({ shared, open: true });
}

export function PageShareHost() {
  const { shared, open } = usePageShare();
  if (!open || shared === null) return null;
  return <PageShareBody shared={shared} />;
}

function PageShareBody({ shared }: { shared: PageShare }) {
  const machine = useMachinesStore((state) => state.machines.find((one) => one.id === shared.machineId));
  const title = shared.title.trim().length > 0 ? shared.title : 'Live page';
  return (
    <ShareLinkSheet
      visible
      machine={machine}
      target={{ kind: 'page', pageId: shared.pageId, title }}
      onClose={() => usePageShare.setState({ shared: null, open: false })}
    />
  );
}
