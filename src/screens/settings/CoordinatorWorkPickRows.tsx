/**
 * Settings › Coordinators › Thread models on the phone: each kind of work is one row with its pick's agent logo,
 * model and effort that opens the chat's model sheet (`ModelMenuSheet.tsx`), as the Autopilot supervisor rows do
 * (`AutopilotSupervisorRows.tsx`). The computer projects the sheet over the agents that can start threads and saves a
 * pick into its shared coordinator setup (`/api/coordinatorWorkMenu`, server/src/server/coordinator_work_menu.rs in
 * the main repo); a pick's answer carries the page.
 *
 * CDXC:Coordinators 2026-12-08 SEE-ALSO: the user's decision ("show this picker everywhere in settings we show
 * ability to pick a model ... no need for 2 dropdowns") is in server/src/server/coordinator_work_menu.rs (main repo);
 * the desktop's rows are apps/desktop/src/app/window/settings_modal/tabs/coordinators/work_picker.rs.
 *
 * CDXC:Coordinators 2027-01-01 DECISION: User (GitHub discussion #3600, picked "Below each other"): a kind of work can
 * name several models, below each other in the order they are used, reordered with a hold and a drag. With one model
 * the row looks as it did, and Add another model under its sheet's button is the only new thing.
 */

import { useCallback, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { openAgentClisScreen } from '../../agents/missingAgent';
import { AGENT_ICONS } from '../../assets/agentIcons.generated';
import { agentAccent } from '../../chat/native/composer/agentColors';
import { Glyph } from '../../chat/native/composer/icons';
import type { JsonRecord } from '../../chat/native/composer/json';
import { ModelMenuSheet } from '../../chat/native/composer/ModelMenuSheet';
import { useTranscriptTheme } from '../../chat/native/transcript/theme';
import type { UserAction } from '../../chat/rust/actions';
import { chatMachineLink } from '../../chat/rust/machine-link';
import Chevron from '../../components/common/Chevron';
import { ReorderHandle } from '../../components/common/ReorderHandle';
import type { MachineRecord } from '../../machines/store';
import { modelPickerOpened } from './modelPickerOpened';
import { favorites, PickRow, toggleFavorite } from './AutopilotSupervisorRows';
import { SettingsSearchAnchor } from './search/SettingsSearchAnchor';
import { useRowStyle, useSettingsStyles } from './SettingsControls';

const CALL_TIMEOUT_MS = 15_000;
/** How many models a kind of work can name (server/src/coordinators/setup_lineup.rs in the main repo). */
const MODELS_MAX = 6;
const MODEL_ROW_HEIGHT = 48;

/** A kind of work as the page sends it, and its row's title. */
export type WorkKind = { kind: 'large' | 'focused' | 'simple'; title: string };
/** A saved pick as the computer's setup keeps it. */
export type WorkPickLabels = {
  agent: string;
  agentLabel?: string;
  model: string;
  modelLabel?: string;
  effort: string;
  effortLabel?: string;
};

/** The place in a kind's list the open sheet is for; the one after the last adds a model. */
type Place = { kind: WorkKind['kind']; at: number };
type MenuView = { tab: string | null; query: string; legacyOpen: boolean };

/** "Claude" for "Claude CLI". */
function agentName(name: string): string {
  return name.endsWith(' CLI') ? name.slice(0, -4) : name;
}

/** How a pick reads on its row: "Opus 5.5 · High", or the agent's name when it starts on its own model. */
function pickLabel(pick: WorkPickLabels): string {
  const model = pick.modelLabel ?? '';
  const effort = pick.effortLabel ?? '';
  if (model === '') return agentName(pick.agentLabel ?? pick.agent);
  return effort === '' ? model : `${model} · ${effort}`;
}

export function CoordinatorWorkPickRows({
  machine,
  kinds,
  picks,
  lists,
  icons,
  set,
  onView,
  onError,
}: {
  machine: MachineRecord;
  kinds: readonly WorkKind[];
  /** Each kind's saved models in the order they are used, in `kinds` order. */
  picks: WorkPickLabels[][];
  /** The computer's Ghostex knows several models for a kind of work. */
  lists: boolean;
  /** Each agent id's logo name. */
  icons: Record<string, string>;
  /** Saves one change of the setup (`setCoordinatorSettings`). */
  set: (change: Record<string, unknown>) => void;
  /** A pick's answer: the page's new state. */
  onView: (page: unknown) => void;
  onError: (message: string) => void;
}) {
  const [place, setPlace] = useState<Place | null>(null);
  const [menu, setMenu] = useState<JsonRecord | null>(null);
  const view = useRef<MenuView>({ tab: null, query: '', legacyOpen: false });
  /** Only the latest menu read lands. */
  const reads = useRef(0);
  /** The tab the computer was told is open (`modelPickerOpened`). */
  const told = useRef<string | null>(null);

  const rpc = useCallback(
    async (params: Record<string, unknown>): Promise<unknown> => {
      const answer = await chatMachineLink(machine).rpc('coordinatorWorkMenu', params, CALL_TIMEOUT_MS);
      if (answer.error !== null) throw new Error(answer.error.message);
      return answer.result;
    },
    [machine],
  );

  const params = useCallback(
    async (op: string, which: Place) => ({
      op,
      kind: which.kind,
      at: which.at,
      tab: view.current.tab,
      query: view.current.query,
      legacyOpen: view.current.legacyOpen,
      favorites: await favorites(),
    }),
    [],
  );

  /** The latest `read`, for the read that runs once the computer has the agent's new list. */
  const readRef = useRef<(which: Place) => Promise<boolean>>(async () => false);
  const read = useCallback(
    async (which: Place): Promise<boolean> => {
      const id = ++reads.current;
      try {
        const answer = (await rpc(await params('menu', which))) as JsonRecord | null;
        if (id !== reads.current) return false;
        const next = answer?.menu;
        if (next === null || typeof next !== 'object') {
          onError('Ghostex has no model lineup yet.');
          return false;
        }
        setMenu(next as JsonRecord);
        modelPickerOpened(machine, next as JsonRecord, told, () => void readRef.current(which));
        return true;
      } catch (error) {
        if (id === reads.current) onError(error instanceof Error ? error.message : String(error));
        return false;
      }
    },
    [machine, rpc, params, onError],
  );
  readRef.current = read;

  const open = async (which: Place): Promise<void> => {
    view.current = { tab: null, query: '', legacyOpen: false };
    told.current = null;
    // The sheet closes itself without a menu, so it opens once the first one is in.
    if (await read(which)) setPlace(which);
  };

  const close = useCallback(() => {
    setPlace(null);
    setMenu(null);
    told.current = null;
    reads.current += 1;
  }, []);

  const pick = useCallback(
    async (which: Place, change: Record<string, unknown>, closes: boolean): Promise<void> => {
      if (closes) close();
      try {
        const answer = (await rpc({ ...(await params('pick', which)), ...change })) as JsonRecord | null;
        if (answer?.page !== null && typeof answer?.page === 'object') onView(answer.page);
        if (!closes) await read(which);
      } catch (error) {
        onError(error instanceof Error ? error.message : String(error));
      }
    },
    [close, rpc, params, onView, onError, read],
  );

  const dispatch = useCallback(
    (action: UserAction): void => {
      if (place === null) return;
      const record = action as unknown as JsonRecord & { type: string };
      switch (record.type) {
        case 'modelMenuView': {
          const next = { ...view.current };
          if ('tab' in record) next.tab = typeof record.tab === 'string' ? record.tab : null;
          if (typeof record.query === 'string') next.query = record.query;
          if (typeof record.legacyOpen === 'boolean') next.legacyOpen = record.legacyOpen;
          // Another tab starts with the Legacy models shut, as on the desktop card.
          if (next.tab !== view.current.tab) next.legacyOpen = false;
          view.current = next;
          void read(place);
          return;
        }
        case 'modelMenuPick':
          void pick(
            place,
            { key: record.key, ...(typeof record.effort === 'string' ? { effort: record.effort } : {}) },
            true,
          );
          return;
        case 'modelMenuTrait':
          void pick(place, { trait: { id: record.id, value: record.value } }, false);
          return;
        case 'modelMenuFavorite':
          if (typeof record.key === 'string') void toggleFavorite(record.key).then(() => read(place));
          return;
        case 'openAgentSettings':
          close();
          openAgentClisScreen(machine.id);
          return;
        default:
          return;
      }
    },
    [place, read, pick, close, machine.id],
  );

  const labels = (saved: WorkPickLabels) => ({
    agent: saved.agent,
    agentName: agentName(saved.agentLabel ?? saved.agent),
    icon: icons[saved.agent] || saved.agent,
    model: saved.modelLabel ?? saved.model,
    effort: saved.effortLabel ?? null,
    label: pickLabel(saved),
  });
  /** The models of the kind the open sheet is for. */
  const opened = place === null ? [] : (picks[kinds.findIndex((entry) => entry.kind === place.kind)] ?? []);
  const adds = place !== null && place.at >= opened.length;

  return (
    <>
      {kinds.map((entry, index) => {
        const models = picks[index] ?? [];
        const first = models[0];
        return models.length > 1 ? (
          <WorkModels
            key={entry.kind}
            title={entry.title}
            models={models.map(labels)}
            onOpen={(at) => void open({ kind: entry.kind, at })}
            onMove={(at, moveTo) => set({ work: { kind: entry.kind, at, moveTo } })}
          />
        ) : (
          <PickRow
            key={entry.kind}
            title={entry.title}
            label={first === undefined ? null : labels(first)}
            onPress={() => void open({ kind: entry.kind, at: 0 })}
          />
        );
      })}
      <ModelMenuSheet
        menu={menu}
        visible={place !== null}
        ownProvider=""
        onClose={close}
        dispatch={dispatch}
        applyLabel={adds ? 'Add this model' : 'Use this model'}
        footer={
          place === null || !lists || adds ? undefined : (
            <View style={local.actions}>
              {opened.length < MODELS_MAX ? (
                <SheetAction
                  icon="plus"
                  label="Add another model"
                  onPress={() => void open({ kind: place.kind, at: opened.length })}
                />
              ) : null}
              {opened.length > 1 ? (
                <SheetAction
                  icon="trash"
                  label="Remove"
                  onPress={() => {
                    close();
                    set({ work: { kind: place.kind, at: place.at, remove: true } });
                  }}
                />
              ) : null}
            </View>
          )
        }
      />
    </>
  );
}

type ModelLabel = { icon: string; agentName: string; label: string };

/** A kind of work with several models: its title, then the models in the order they are used. */
function WorkModels({
  title,
  models,
  onOpen,
  onMove,
}: {
  title: string;
  models: ModelLabel[];
  /** The model at this place; the one after the last adds one. */
  onOpen: (at: number) => void;
  onMove: (from: number, to: number) => void;
}) {
  const styles = useSettingsStyles();
  const row = useRowStyle();
  const P = useTranscriptTheme();
  const [drag, setDrag] = useState<{ at: number; dy: number } | null>(null);
  const move = (from: number, to: number): void => {
    if (to !== from && to >= 0 && to < models.length) onMove(from, to);
  };
  return (
    <SettingsSearchAnchor label={title}>
      <View style={row}>
        <Text style={styles.labelText}>{title}</Text>
      </View>
      {models.map((model, at) => {
        const Icon = AGENT_ICONS[model.icon];
        const held = drag?.at === at;
        return (
          <View
            key={`${model.icon}:${model.label}`}
            style={[
              local.model,
              held ? { transform: [{ translateY: drag.dy }], zIndex: 2, backgroundColor: P.menu, borderRadius: 10 } : null,
            ]}
          >
            <ReorderHandle
              label={`Move ${model.label}, place ${at + 1} of ${models.length}`}
              color={P.muted}
              onAccessibilityAction={(event) =>
                move(at, event.nativeEvent.actionName === 'moveUp' ? at - 1 : at + 1)
              }
              onLift={() => setDrag({ at, dy: 0 })}
              onMove={(dy) => setDrag({ at, dy })}
              onDrop={(dy) => {
                setDrag(null);
                const to = at + Math.round(dy / MODEL_ROW_HEIGHT);
                move(at, Math.max(0, Math.min(models.length - 1, to)));
              }}
              onCancel={() => setDrag(null)}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${title}, ${at === 0 ? '' : 'then '}${model.agentName}, ${model.label}`}
              accessibilityHint="Opens the choices"
              onPress={() => onOpen(at)}
              style={({ pressed }) => [local.pick, pressed ? styles.rowPressed : null]}
            >
              {at === 0 ? null : <Text style={[local.then, { color: P.muted }]}>then</Text>}
              {Icon === undefined ? null : <Icon size={16} color={agentAccent(model.icon, P.light)} />}
              <Text style={[styles.value, local.pickText]} numberOfLines={1}>
                {model.label}
              </Text>
              <Chevron down />
            </Pressable>
          </View>
        );
      })}
      {models.length < MODELS_MAX ? (
        <SheetAction icon="plus" label="Add model" onPress={() => onOpen(models.length)} />
      ) : null}
    </SettingsSearchAnchor>
  );
}

function SheetAction({ icon, label, onPress }: { icon: 'plus' | 'trash'; label: string; onPress: () => void }) {
  const P = useTranscriptTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [local.action, pressed ? { backgroundColor: P.ink(0.05) } : null]}
    >
      <Glyph name={icon} size={16} color={P.muted} />
      <Text style={[local.actionText, { color: P.foreground }]}>{label}</Text>
    </Pressable>
  );
}

const local = StyleSheet.create({
  model: { flexDirection: 'row', alignItems: 'center', height: MODEL_ROW_HEIGHT },
  pick: {
    flex: 1,
    minWidth: 0,
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingRight: 12,
    borderRadius: 10,
  },
  pickText: { flex: 1, minWidth: 0, textAlign: 'left' },
  then: { fontSize: 13 },
  actions: { paddingHorizontal: 8 },
  action: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    borderRadius: 10,
  },
  actionText: { fontSize: 14 },
});
