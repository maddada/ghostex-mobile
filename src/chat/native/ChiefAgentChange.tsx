/**
 * Another agent's model picked in Ghostex AI's own chat (the core's `changeChiefAgent`): the same change as Change Agent
 * on its row, asked the same way. Ghostex AI is one chat per computer, so it moves to the agent with its memory and
 * threads; a Handoff would start an ordinary chat beside it.
 * SEE-ALSO: apps/desktop/src/app/native_sidebar/chief_agents.rs (`change_chief_agent_from_chat`),
 * screens/SessionsScreen.tsx (`runChief`, the row's Change Agent).
 */

import { useState } from 'react';

import { reportMissingAgentError } from '../../agents/missingAgent';
import { chiefSetAgentCommand, chiefStatusCommand } from '../../commands/ghostexCli';
import ConfirmDialog from '../../components/common/ConfirmDialog';
import { runGhostexCli } from '../../components/sessions/cli';
import { CHIEF_CHANGE_AGENT_BODY, CHIEF_CHANGE_AGENT_TITLE, parseChiefAgents } from '../../contract/chief';
import type { MachineConnectionTarget } from '../../machines/credentials';
import { openSessionTab } from './sessionShell';

/** The core's `changeChiefAgent` params. */
export type ChiefAgentPick = { provider: string; model: string; effort: string };

const FAILED_TITLE = "The agent didn't change";

export function ChiefAgentChange({
  pick,
  machine,
  onClose,
  onFailure,
}: {
  pick: ChiefAgentPick | null;
  machine: MachineConnectionTarget;
  onClose: () => void;
  onFailure: (title: string, message: string) => void;
}) {
  const [starting, setStarting] = useState(false);
  if (pick === null) return null;

  const change = async (): Promise<void> => {
    const status = await runGhostexCli(machine, chiefStatusCommand());
    const agent = parseChiefAgents(status.json).find((candidate) => candidate.family === pick.provider);
    if (agent === undefined) {
      onFailure("Ghostex AI can't run on that agent", 'Pick one that Change Agent lists: hold Ghostex AI in the list.');
      return;
    }
    const answer = await runGhostexCli(machine, chiefSetAgentCommand(agent.agentId, pick));
    const chief = (answer.json as { chief?: { projectId?: unknown; sessionId?: unknown } } | null)?.chief;
    if (typeof chief?.sessionId === 'string' && typeof chief.projectId === 'string') {
      await openSessionTab(machine, chief.sessionId, chief.projectId);
    }
  };

  return (
    <ConfirmDialog
      visible
      title={CHIEF_CHANGE_AGENT_TITLE}
      body={CHIEF_CHANGE_AGENT_BODY}
      confirmLabel="Change Agent"
      onConfirm={() => {
        if (starting) return;
        setStarting(true);
        onClose();
        void change()
          .catch((error: unknown) => {
            if (reportMissingAgentError(machine.id, error)) return;
            onFailure(FAILED_TITLE, error instanceof Error ? error.message : String(error));
          })
          .finally(() => setStarting(false));
      }}
      onCancel={onClose}
    />
  );
}
