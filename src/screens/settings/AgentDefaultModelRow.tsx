/**
 * Settings › Agents › an agent › Default model: the model and effort its new chats start on
 * (`agentDefaultModels.<agent>`, `agentDefaultEfforts.<agent>`), picked in the chat's model sheet limited to that agent,
 * as on the desktop. The computer projects the sheet (`/api/agentDefaultModelMenu`, which saves nothing) and this row
 * saves the answer.
 *
 * SEE-ALSO: server/src/server/agent_default_model_menu.rs (the user's decision, Q919),
 * apps/desktop/src/app/window/settings_modal/tabs/agents/default_model_picker.rs.
 */

import { useCallback, useRef, useState } from 'react';

import { openAgentClisScreen } from '../../agents/missingAgent';
import type { JsonRecord } from '../../chat/native/composer/json';
import { ModelMenuSheet } from '../../chat/native/composer/ModelMenuSheet';
import type { UserAction } from '../../chat/rust/actions';
import { chatMachineLink } from '../../chat/rust/machine-link';
import type { FeedbackAgentOption } from '../../feedback/feedbackAgent';
import type { MachineRecord } from '../../machines/store';
import {
  loadAgentSettings,
  saveAgentSettings,
  type AgentSettings,
  type AgentSettingsSaveError,
} from '../../settings/agentSettings';
import type { NativeModeFamily } from '../../settings/nativeModeAgents';
import { saveErrorCard } from './AgentCompactionRows';
import { favorites, PickRow, toggleFavorite } from './AutopilotSupervisorRows';
import { modelPickerOpened } from './modelPickerOpened';
import { RowWithCard } from './SettingsControls';

const CALL_TIMEOUT_MS = 15_000;
const ROW = 'agentDefaultModels';

type Pick = { model: string; effort: string };
type MenuView = { query: string; legacyOpen: boolean };

function withPick(map: Record<string, string>, family: string, value: string): Record<string, string> {
  const { [family]: _before, ...others } = map;
  return value === '' ? others : { ...others, [family]: value };
}

export function AgentDefaultModelRow({
  machine,
  family,
  agent,
  values,
  saveError,
}: {
  machine: MachineRecord;
  family: NativeModeFamily;
  agent: FeedbackAgentOption;
  values: AgentSettings;
  saveError: AgentSettingsSaveError | null;
}) {
  const [open, setOpen] = useState(false);
  const [menu, setMenu] = useState<JsonRecord | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const view = useRef<MenuView>({ query: '', legacyOpen: false });
  /** What the sheet's rows are picked against: the saved pick or the usual model, then each change made while open. */
  const current = useRef<Pick>({ model: '', effort: '' });
  /** Only the latest menu read lands. */
  const reads = useRef(0);
  const told = useRef<string | null>(null);

  const call = useCallback(
    async (op: 'menu' | 'pick', change: Record<string, unknown> = {}): Promise<JsonRecord> => {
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
      if (id === reads.current) setProblem(error instanceof Error ? error.message : String(error));
      return false;
    }
  }, [call, machine]);
  readRef.current = read;

  const show = async (): Promise<void> => {
    view.current = { query: '', legacyOpen: false };
    // With nothing saved, the sheet starts on the model the row names, as on the desktop, not on its first one.
    const usual = agent.models.find((model) => model.label === agent.usualModel)?.value ?? '';
    current.current = { model: values.models[family] ?? usual, effort: values.efforts[family] ?? '' };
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
        const answer = (await call('pick', change)).pick as Partial<Pick> | undefined;
        const next = { model: answer?.model ?? '', effort: answer?.effort ?? '' };
        if (next.model === '') return;
        current.current = next;
        const models = withPick(values.models, family, next.model);
        const efforts = withPick(values.efforts, family, next.effort);
        const saved = await saveAgentSettings(
          machine,
          ROW,
          { agentDefaultModels: models, agentDefaultEfforts: efforts },
          (before) => ({ ...before, models, efforts }),
        );
        // The row's words come from the computer, which knows the model's name.
        if (saved) await loadAgentSettings(machine);
        if (!closes) await read();
      } catch (error) {
        setProblem(error instanceof Error ? error.message : String(error));
      }
    },
    [close, call, values, family, machine, read],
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

  const label = agent.usualModel ?? "The agent's own";
  return (
    <>
      <RowWithCard
        card={
          problem === null
            ? saveErrorCard(saveError, ROW)
            : { tone: 'error', title: "Couldn't open the model list", detail: problem }
        }
      >
        <PickRow
          title="Default model"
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
