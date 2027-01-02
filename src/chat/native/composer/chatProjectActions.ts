import {
  lastRunEntry,
  quickActionDisplayName,
  quickActionEntries,
  quickActionListRows,
  type QuickActionRef,
} from '../../../actions/quickActions';
import { runQuickAction, type QuickActionRun, type QuickActionRunHost } from '../../../actions/runAction';
import { beginOpening } from '../../../app/currentOpening';
import { clearToast, showToast } from '../../../components/common/toastStore';
import { useLauncherStore } from '../../../components/sessions/launcherStore';
import { projectHeaderOf } from '../../../contract/grouping';
import { resolveAgentIconId, type GhostexMobileSummary } from '../../../contract/mobileSummary';
import { ActionCopy, ChatMenuCopy } from '../../../copy';
import { useInventoryStore } from '../../../inventory/store';
import { pairingEpoch, samePairing } from '../../../machines/pairingEpoch';
import { isMachineEnabled } from '../../../machines/store';
import { CommandWithdrawn } from '../../../remote/commands';
import { machineRecordFor } from '../../../screens/terminal-screen/session-lookups';
import { useSettingsStore } from '../../../settings/store';
import { attachSessionKey, TerminalOpenTimedOut, useTerminalStore } from '../../../terminal/sessions';
import { holdTerminal } from '../../../terminal/terminalHold';
import type { MenuRow } from './MenuSheet';

type ChatTarget = { machineId: string; projectId: string; sessionId: string };
type Summary = GhostexMobileSummary | null | undefined;

function offered({ machineId, projectId, sessionId }: ChatTarget, summary: Summary) {
  if (!summary || !machineId || !projectId || !sessionId) return null;
  const matches = summary.sessions.filter((session) => session.sessionId === sessionId);
  if (matches.length !== 1 || matches[0]?.projectId !== projectId) return null;
  // A chat may be listed under Chats, an enclosing project or a repository copy. Only its own project can run it.
  const projects = summary.projects.filter((project) => project.projectId === projectId);
  if (projects.length !== 1 || projects[0]?.isHome || projects[0]?.isNoProject) return null;
  const header = projectHeaderOf(machineId, summary, projectId, { throughCollections: true });
  if (!header) return null;
  const entries = quickActionEntries(
    header.quickActions,
    summary.globalQuickActionsSupported ? summary.globalQuickActions : [],
  ).filter(({ action }) => action.commandId && (action.actionType !== 'browser' || action.url));
  return { entries, projectTitle: header.title };
}

export function chatActionRow(target: ChatTarget, summary: Summary, last?: QuickActionRef): MenuRow | undefined {
  const available = offered(target, summary);
  if (!available) return undefined;
  const current = lastRunEntry(available.entries, last);
  if (!current) return undefined;
  return {
    label: ChatMenuCopy.labels.projectActions,
    iconPath: current.action.actionType === 'browser' ? 'titlebar/world.svg' : 'titlebar/player-play.svg',
    children: quickActionListRows(available.entries, last).map((row): MenuRow => {
      if (row.kind === 'heading') return { heading: true, label: row.label };
      if (row.kind === 'separator') return { separator: true };
      const { action, scope } = row.entry;
      const label = quickActionDisplayName(action);
      return {
        id: row.key,
        label,
        icon: resolveAgentIconId(action.icon, action.actionType === 'browser' ? 'browser' : label),
        checked: row.selected,
        command: {
          type: 'host',
          action: 'runChatAction',
          ...target,
          epoch: pairingEpoch(target.machineId),
          scope,
          commandId: action.commandId,
          actionType: action.actionType,
          url: action.url,
        },
      };
    }),
  };
}

/** Never run the command or URL kept by the sheet. Resolve it in the current offer on the same computer. */
export function resolveChatAction(target: ChatTarget, summary: Summary, command: MenuRow): QuickActionRun | null {
  const { machineId, sessionId, projectId } = target;
  if (
    command.machineId !== machineId ||
    command.sessionId !== sessionId ||
    command.projectId !== projectId ||
    command.epoch !== pairingEpoch(machineId)
  )
    return null;
  const available = offered(target, summary);
  if (!available) return null;
  const matches = available.entries.filter(
    ({ scope, action }) =>
      scope === command.scope &&
      action.commandId === command.commandId &&
      action.actionType === command.actionType &&
      action.url === command.url,
  );
  const entry = matches[0];
  return matches.length === 1 && entry ? { entry, projectId, projectTitle: available.projectTitle } : null;
}

export async function runChatAction(
  target: ChatTarget,
  command: MenuRow,
  openWebPreview: QuickActionRunHost['openWebPreview'],
  openUrl: QuickActionRunHost['openUrl'],
): Promise<void> {
  const { machineId, projectId, sessionId } = target;
  const machine = machineRecordFor(machineId);
  const selected = () => useTerminalStore.getState().selectedSessionKey === attachSessionKey(machineId, sessionId);
  const inventory = () => useInventoryStore.getState().inventoriesByMachineId[machineId];
  const epoch = pairingEpoch(machineId);
  const paired = () => {
    const record = machineRecordFor(machineId);
    return record !== null && isMachineEnabled(record) && samePairing(machineId, epoch);
  };
  const resolve = () =>
    selected() && paired() && useSettingsStore.getState().settings.chatMenuTiles?.includes('projectActions')
      ? resolveChatAction(target, inventory()?.summary, command)
      : null;
  const run = resolve();
  if (!machine || !run) {
    showToast(ChatMenuCopy.missingAction, { error: true });
    return;
  }
  const { scope, action } = run.entry;
  if (action.commandId)
    useLauncherStore.getState().setLastAction(machineId, projectId, { scope, commandId: action.commandId });
  const opening = action.actionType === 'terminal' ? beginOpening(null) : null;
  const current = () => opening?.current() === true && selected() && paired();
  let withdrawn = false;
  let progress = 0;
  await runQuickAction(
    {
      machine,
      globalQuickActionsSupported: () => inventory()?.summary?.globalQuickActionsSupported === true,
      beforeTerminalStart: () => {
        if (opening?.current() && resolve()) return;
        withdrawn = true;
        throw new CommandWithdrawn(ChatMenuCopy.missingAction);
      },
      refresh: async () => {
        if (!paired()) throw new Error(ChatMenuCopy.missingAction);
        await useInventoryStore.getState().refreshMachineFresh(machine);
        const error = inventory()?.lastError;
        if (error) throw new Error(error);
      },
      attach: async (created) => {
        if (!opening || !current()) return;
        const key = attachSessionKey(machineId, created);
        const session = inventory()?.summary?.sessions.find((item) => item.sessionId === created);
        // The action may no longer be offered after it ran. From here on check the two sessions, not the command.
        const sameProject = () => {
          const sessions = inventory()?.summary?.sessions;
          if (!sessions || !paired() || created === sessionId) return false;
          const source = sessions.filter((item) => item.sessionId === sessionId);
          const output = sessions.filter((item) => item.sessionId === created);
          if (source.length !== 1 || source[0]?.projectId !== projectId) return false;
          // A new terminal can be absent from the first list. Never follow one that moved or disappeared.
          return output.length === 0 ? !session : output.length === 1 && output[0]?.projectId === projectId;
        };
        if (!sameProject()) throw new Error(ChatMenuCopy.missingAction);
        let timedOut = false;
        // Connecting can outlive the chat. Do not select the tab until the person is still there at completion.
        try {
          await useTerminalStore
            .getState()
            .attachSession(
              machine,
              { sessionId: created, projectId, title: session?.displayTitle },
              { current: () => current() && sameProject(), select: false },
            );
        } catch (error) {
          if (!(error instanceof TerminalOpenTimedOut)) throw error;
          timedOut = true;
        }
        const outputTab = () => useTerminalStore.getState().tabs.find((tab) => tab.sessionKey === key);
        const stillOurs = () => sameProject() && outputTab()?.ghostexProjectId === projectId;
        // The native promise can settle before the state event. Only the latter proves the terminal opened.
        const finish = () => {
          const tab = outputTab();
          if (!current() || !tab) return;
          if (!stillOurs()) {
            showToast(ChatMenuCopy.missingAction, { error: true });
            return;
          }
          if (tab.state !== 'open' && !(timedOut && tab.state === 'failed')) {
            if (tab.error) showToast(tab.error, { error: true });
            return;
          }
          opening.opens(key, stillOurs);
          if (timedOut) holdTerminal(key);
          useTerminalStore.getState().selectTab(key, { scrollToBottom: false });
        };
        if (!current() || outputTab()?.state !== 'opening') return finish();
        const stop = useTerminalStore.subscribe(() => {
          if (current() && outputTab()?.state === 'opening') return;
          stop();
          finish();
        });
      },
      openWebPreview,
      openUrl,
      setProgress: (message) => {
        if (message === null) clearToast(progress);
        else progress = showToast(message, { lasting: true });
      },
      showStatus: (message) => showToast(message),
      showStartFailure: ({ name, message }) =>
        showToast(withdrawn ? ChatMenuCopy.missingAction : message, {
          title: ActionCopy.startFailedTitle(name),
          error: true,
        }),
    },
    run,
  );
}
