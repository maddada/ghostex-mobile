/**
 * Make Coordinator's dialog, for the long-press menu and the chat's and terminal's ⋯: what it does, an optional goal,
 * and the button that does it, as the desktop's dialog has them (apps/desktop/src/app/window/new_coordinator_modal.rs).
 * It leaves while the computer works and comes back with the computer's own words, and the goal as typed, when it
 * refuses.
 *
 * CDXC:Coordinators 2026-12-30 FIX: User: "Clicking Make Coordinator here in the phone doesn't do anything." The first
 * tap only turned the small tile's label into "Are you sure?" for 4 seconds, which went unseen. It asks here instead of
 * in place (common/confirmInPlace.ts), because nothing takes the role away again: the agent gets its message at once.
 */

import { useEffect, useRef, useState } from 'react';

import PromptDialog from '../../components/common/PromptDialog';
import { CoordinatorStartCopy } from '../../copy/coordinatorStart';
import type { GhostexSession } from '../../contract/mobileSummary';
import type { MachineRecord } from '../../machines/store';
import { sessionTitle } from './session-actions';
import { makeCoordinator, type SessionMenuFeedback } from './session-menu-actions';

export default function MakeCoordinatorDialog({
  machine,
  session,
  feedback,
  onClose,
}: {
  machine: MachineRecord;
  session: GhostexSession;
  feedback: SessionMenuFeedback;
  onClose: () => void;
}) {
  const [asking, setAsking] = useState(true);
  const [goal, setGoal] = useState('');
  const [error, setError] = useState<string | null>(null);
  // From the press until the answer: the sheet still takes a tap or Android's Back while it slides away.
  const working = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const make = async (typed: string): Promise<void> => {
    if (working.current) return;
    working.current = true;
    setGoal(typed);
    setError(null);
    setAsking(false);
    const refused = await makeCoordinator(machine, session, typed, feedback);
    working.current = false;
    if (refused === null) {
      // Gone already, `onClose` would close whatever the user has opened since.
      if (mounted.current) onClose();
    } else if (mounted.current) {
      setError(refused);
      setAsking(true);
    } else feedback.notify(refused, true);
  };

  return (
    <PromptDialog
      visible={asking}
      title={CoordinatorStartCopy.make}
      body={CoordinatorStartCopy.makeSays(sessionTitle(session))}
      label={CoordinatorStartCopy.goal}
      placeholder={CoordinatorStartCopy.goalExample}
      hint={CoordinatorStartCopy.adopt}
      initialValue={goal}
      error={error}
      confirmLabel={CoordinatorStartCopy.make}
      onSubmit={(typed) => void make(typed)}
      onCancel={() => {
        if (!working.current) onClose();
      }}
    />
  );
}
