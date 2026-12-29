/**
 * Settings › Agents › an agent › Model: the model and effort its new chats start on
 * (`agentDefaultModels.<agent>`, `agentDefaultEfforts.<agent>`), picked in the chat's model sheet limited to that agent,
 * as on the desktop. The computer projects the sheet and saves the pick (`/api/agentDefaultModelMenu`): it picks from its
 * own list, so a model it doesn't have can't be saved, and changes that agent alone. A computer without
 * `agentDefaultModelWrites` shows its model here, and a tap says it needs an update.
 *
 * SEE-ALSO: server/src/server/agent_default_model_menu.rs (the user's decisions, Q919 and Q3198),
 * apps/desktop/src/app/window/settings_modal/tabs/agents/default_model_picker.rs.
 */

import { useCallback, useRef, useState } from 'react';

import { openAgentClisScreen } from '../../agents/missingAgent';
import type { JsonRecord } from '../../chat/native/composer/json';
import { ModelMenuSheet } from '../../chat/native/composer/ModelMenuSheet';
import type { UserAction } from '../../chat/rust/actions';
import { chatMachineLink } from '../../chat/rust/machine-link';
import type { FeedbackAgentOption } from '../../feedback/feedbackAgent';
import { machineName, type MachineRecord } from '../../machines/store';
import { UpdateComputerCard } from '../../machines/UpdateComputerCard';
import { loadAgentSettings, type AgentSettings } from '../../settings/agentSettings';
import type { NativeModeFamily } from '../../settings/nativeModeAgents';
import { favorites, PickRow, toggleFavorite } from './AutopilotSupervisorRows';
import { modelPickerOpened } from './modelPickerOpened';
import { type RowCardSpec, RowWithCard } from './SettingsControls';

const CALL_TIMEOUT_MS = 15_000;

type Pick = { model: string; effort: string };
type MenuView = { query: string; legacyOpen: boolean };

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function AgentDefaultModelRow({
  machine,
  family,
  agent,
  values,
}: {
  machine: MachineRecord;
  family: NativeModeFamily;
  agent: FeedbackAgentOption;
  values: AgentSettings;
}) {
  const [open, setOpen] = useState(false);
  const [menu, setMenu] = useState<JsonRecord | null>(null);
  const [problem, setProblem] = useState<{ title: string; detail: string } | null>(null);
  const [tooOld, setTooOld] = useState(false);
  const view = useRef<MenuView>({ query: '', legacyOpen: false });
  /** What the sheet's rows are picked against: the saved pick or the usual model, then each change made while open. */
  const current = useRef<Pick>({ model: '', effort: '' });
  /** Only the latest menu read lands. */
  const reads = useRef(0);
  const told = useRef<string | null>(null);

  const call = useCallback(
    async (op: 'menu' | 'save', change: Record<string, unknown> = {}): Promise<JsonRecord> => {
      const answer = await chatMachineLink(machine).rpc(
        'agentDefaultModelMenu',
        { op, agent: agent.icon, ...current.current, ...view.current, favorites: await favorites(), ...change },
        CALL_TIMEOUT_MS,
      );
      if (answer.error !== null) throw new Error(answer.error.message);
      return (answer.result ?? {}) as JsonRecord;
    },
    [machine, agent.icon],
  );

  /** The latest `read`, for the read that runs once the computer has the agent's new list. */
  const readRef = useRef<() => Promise<boolean>>(async () => false);
  const read = useCallback(async (): Promise<boolean> => {
    const id = ++reads.current;
    try {
      const next = (await call('menu')).menu;
      if (id !== reads.current) return false;
      if (next === null || typeof next !== 'object') throw new Error('Ghostex has no model list yet.');
      setMenu(next as JsonRecord);
      modelPickerOpened(machine, next as JsonRecord, told, () => void readRef.current());
      return true;
    } catch (error) {
      if (id === reads.current) setProblem({ title: "Couldn't open the model list", detail: reason(error) });
      return false;
    }
  }, [call, machine]);
  readRef.current = read;

  const show = async (): Promise<void> => {
    if (!values.canSetModels) {
      setTooOld(true);
      return;
    }
    view.current = { query: '', legacyOpen: false };
    // With nothing saved, the sheet starts on the model and effort the row names, as on the desktop.
    const usual = agent.models.find((model) => model.label === agent.usualModel)?.value ?? '';
    current.current = { model: values.models[family] ?? usual, effort: values.efforts[family] ?? agent.usualEffort?.value ?? '' };
    told.current = null;
    setProblem(null);
    // The sheet closes itself without a menu, so it opens once the first one is in.
    if (await read()) setOpen(true);
  };

  const close = useCallback(() => {
    setOpen(false);
    setMenu(null);
    told.current = null;
    reads.current += 1;
  }, []);

  const pick = useCallback(
    async (change: Record<string, unknown>, closes: boolean): Promise<void> => {
      if (closes) close();
      try {
        const answer = (await call('save', change)).pick as Partial<Pick> | undefined;
        current.current = { model: answer?.model ?? '', effort: answer?.effort ?? '' };
        setProblem(null);
        // The row's words come from the computer, which knows the model's name.
        await Promise.all([loadAgentSettings(machine), closes ? undefined : read()]);
      } catch (error) {
        setProblem({ title: "Couldn't save the default model", detail: reason(error) });
      }
    },
    [close, call, machine, read],
  );

  const dispatch = useCallback(
    (action: UserAction): void => {
      const record = action as unknown as JsonRecord & { type: string };
      switch (record.type) {
        case 'modelMenuView':
          if (typeof record.query === 'string') view.current.query = record.query;
          if (typeof record.legacyOpen === 'boolean') view.current.legacyOpen = record.legacyOpen;
          void read();
          return;
        case 'modelMenuPick':
          void pick(
            { key: record.key, ...(typeof record.effort === 'string' ? { effort: record.effort } : {}) },
            true,
          );
          return;
        case 'modelMenuTrait':
          void pick({ trait: { id: record.id, value: record.value } }, false);
          return;
        case 'modelMenuFavorite':
          if (typeof record.key === 'string') void toggleFavorite(record.key).then(() => read());
          return;
        case 'openAgentSettings':
          close();
          openAgentClisScreen(machine.id);
          return;
        default:
          return;
      }
    },
    [read, pick, close, machine.id],
  );

  const label = [agent.usualModel ?? "The agent's own", agent.usualEffort?.label].filter(Boolean).join(' · ');
  const card: RowCardSpec | null = tooOld && !values.canSetModels
    ? {
        tone: 'warning',
        title: `Update Ghostex on ${machineName(machine)}`,
        render: ({ style }) => (
          <UpdateComputerCard
            machineId={machine.id}
            detail={`Ghostex on ${machineName(machine)} is too old to change this from the phone.`}
            style={style}
          />
        ),
      }
    : problem === null
      ? null
      : { tone: 'error', ...problem };
  return (
    <>
      <RowWithCard card={card}>
        <PickRow
          title="Model"
          help="The model and effort this agent's new chats start on. A chat can switch at any time."
          label={{ agent: agent.agentId, agentName: agent.name, icon: agent.icon, model: label, effort: null, label }}
          onPress={() => void show()}
        />
      </RowWithCard>
      <ModelMenuSheet
        menu={menu}
        visible={open}
        ownProvider=""
        onClose={close}
        dispatch={dispatch}
        applyLabel="Use this model"
      />
    </>
  );
}
