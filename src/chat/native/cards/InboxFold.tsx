/** The Inbox's list under its header row (`FoldBox.tsx`): the header slides, and what is below the list stands still. */

import type { ReactNode } from 'react';

import { FoldBox } from '../../../components/common/fold/FoldBox';

export function InboxFold({
  open,
  moves,
  onMoving,
  children,
}: {
  open: boolean;
  /** False for a chat nobody sees: its list is just there, or gone. */
  moves: boolean;
  /** Told as the list starts to move and once it rests. */
  onMoving: (moving: boolean) => void;
  children: ReactNode;
}) {
  return (
    <FoldBox open={open} moves={moves} onMoving={onMoving} waits={2}>
      {() => children}
    </FoldBox>
  );
}
