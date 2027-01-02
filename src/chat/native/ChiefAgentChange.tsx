/**
 * Another agent's model picked in Ghostex AI's own chat on a computer whose Ghostex is from before 2026-12-24 (the
 * core's `changeChiefAgent`): Ghostex AI moves to a new chat on that agent with its memory and threads, asked as Change
 * Agent on its row does there. A newer computer changes the agent of the same chat, as in every other chat.
 * SEE-ALSO: apps/desktop/src/app/native_sidebar/chief_agents.rs (`change_chief_agent_from_chat`),
 * screens/SessionsScreen.tsx (`runChief`, the row's Change Agent).
 */

import { useRef } from 'react';

import { reportMissingAgentError } from '../../agents/missingAgent';
import { chiefSetAgentCommand, chiefStatusCommand } from '../../commands/ghostexCli';
import ConfirmDialog from '../../components/common/ConfirmDialog';
import { useSheetMount } from '../../components/common/useSheetMount';
import { runGhostexCli } from '../../components/sessions/cli';
import { CHIEF_CHANGE_AGENT_BODY, CHIEF_CHANGE_AGENT_TITLE, parseChiefAgents } from '../../contract/chief';
import type { MachineConnectionTarget } from '../../machines/credentials';
import { openSessionTab } from './sessionShell';

/** The core's `changeChiefAgent` params. */
export type ChiefAgentPick = { provider: string; model: string; effort: string };

const FAILED_TITLE = "The agent didn't change";

type ChiefAgentChangeProps = {
  pick: ChiefAgentPick | null;
  machine: MachineConnectionTarget;
  /** The chat the pick was made in. */
  projectId: string;
  sessionId: string;
  onClose: () => void;
  onFailure: (title: string, message: string) => void;
};

export function ChiefAgentChange(props: ChiefAgentChangeProps) {
  const { mounted, done } = useSheetMount(props.pick !== null);
  return mounted ? <ChiefAgentChangeBody {...props} onAfterClose={done} /> : null;
}

function ChiefAgentChangeBody({
  pick,
  machine,
  projectId,
  sessionId,
  onClose,
  onFailure,
  onAfterClose,
}: ChiefAgentChangeProps & { onAfterClose: () => void }) {
  const starting = useRef(false);
  const lastPick = useRef<ChiefAgentPick | null>(pick);
  if (pick !== null) lastPick.current = pick;
  const activePick = pick ?? lastPick.current;

  const change = async (target: ChiefAgentPick): Promise<void> => {
    const status = await runGhostexCli(machine, chiefStatusCommand());
    // An open chat can still say it is Ghostex AI after another client replaced it.
    const current = (status.json as { chief?: { projectId?: unknown; sessionId?: unknown } } | null)?.chief;
    if (current?.projectId !== projectId || current.sessionId !== sessionId) {
      onFailure(
        'This is an earlier chat',
        'Ghostex AI has moved to a newer chat. Open it from the list to change its agent.',
      );
      return;
    }
    const agent = parseChiefAgents(status.json).find((candidate) => candidate.family === target.provider);
    if (agent === undefined) {
      onFailure("Ghostex AI can't run on that agent", 'Pick one that Change Agent lists: hold Ghostex AI in the list.');
      return;
    }
    const answer = await runGhostexCli(machine, chiefSetAgentCommand(agent.agentId, target));
    const chief = (answer.json as { chief?: { projectId?: unknown; sessionId?: unknown } } | null)?.chief;
    if (typeof chief?.sessionId === 'string' && typeof chief.projectId === 'string') {
      await openSessionTab(machine, chief.sessionId, chief.projectId);
    }
  };

  return (
    <ConfirmDialog
      visible={pick !== null}
      title={CHIEF_CHANGE_AGENT_TITLE}
      body={CHIEF_CHANGE_AGENT_BODY}
      confirmLabel="Change Agent"
      onConfirm={() => {
        if (starting.current || activePick === null) return;
        starting.current = true;
        const target = activePick;
        onClose();
        void change(target)
          .catch((error: unknown) => {
            if (reportMissingAgentError(machine.id, error)) return;
            onFailure(FAILED_TITLE, error instanceof Error ? error.message : String(error));
          })
          .finally(() => {
            starting.current = false;
          });
      }}
      onCancel={onClose}
      onClosed={onAfterClose}
    />
  );
}
