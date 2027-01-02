/**
 * Settings › Coordinators › Thread models on the phone: each kind of work lists its models with their agent logo,
 * model and effort that opens the chat's model sheet (`ModelMenuSheet.tsx`), as the Autopilot supervisor rows do
 * (`AutopilotSupervisorRows.tsx`). The computer projects the sheet over the agents that can start threads and saves a
 * pick into its shared coordinator setup (`/api/coordinatorWorkMenu`, server/src/server/coordinator_work_menu.rs in
 * the main repo); a pick's answer carries the page.
 *
 * CDXC:Coordinators 2026-12-08 SEE-ALSO: the user's decision ("show this picker everywhere in settings we show
 * ability to pick a model ... no need for 2 dropdowns") is in server/src/server/coordinator_work_menu.rs (main repo);
 * the desktop's rows are apps/desktop/src/app/window/settings_modal/tabs/coordinators/work_picker.rs.
 *
 * CDXC:Coordinators 2027-01-01 DECISION:
 * User picked "Title on top, models across the full width" and "Grey, with No room" (Q4261, Q4262).
 * This supersedes #3600's single model beside its title and Add another model in the sheet. Add model
 * sits beside each heading. Keep the order of use and hold to drag.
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
import { currentLanguage, t } from '../../i18n';
import { fill } from '../../i18n/fill';
import { clockTime, dayAndClock, useHour24 } from '../../time/clock';
import type { MachineRecord } from '../../machines/store';
import { modelPickerOpened } from './modelPickerOpened';
import { favorites, toggleFavorite } from './AutopilotSupervisorRows';
import { SettingsSearchAnchor } from './search/SettingsSearchAnchor';
import { useRowStyle, useSettingsStyles } from './SettingsControls';

const CALL_TIMEOUT_MS = 15_000;
/** How many models a kind of work can name (server/src/coordinators/setup_lineup.rs in the main repo). */
const MODELS_MAX = 6;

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

export type NoRoom = { agent: string; model: string; until: string | null; signedOut: boolean };

/** Match the computer's reset label by local calendar day, including across a daylight saving change. */
function roomLabel(row: NoRoom | undefined, now: Date): string | null {
  if (!row) return null;
  if (row.signedOut) return t('Signed out');
  const until = new Date(row.until ?? '');
  if (Number.isNaN(until.getTime())) return t('No room');
  if (until <= now) return null;
  const day = (date: Date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  const days = (day(until) - day(now)) / 86_400_000;
  const format: Intl.DateTimeFormatOptions = days < 7 ? { weekday: 'short' } : { month: 'short', day: 'numeric' };
  const time = days === 0 ? clockTime(until) : dayAndClock(until.toLocaleDateString(currentLanguage(), format), until);
  return fill('No room until {time}', { time });
}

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
  noRoom,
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
  noRoom?: NoRoom[];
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

  useHour24();
  const now = new Date();
  const labels = (saved: WorkPickLabels): ModelLabel => ({
    agentName: agentName(saved.agentLabel ?? saved.agent),
    icon: icons[saved.agent] || saved.agent,
    label: pickLabel(saved),
    status: roomLabel(noRoom?.find((row) => row.agent === saved.agent && row.model === saved.model), now),
  });
  /** The models of the kind the open sheet is for. */
  const opened = place === null ? [] : (picks[kinds.findIndex((entry) => entry.kind === place.kind)] ?? []);
  const adds = lists && place !== null && place.at >= opened.length;

  return (
    <>
      {kinds.map((entry, index) => {
        const models = picks[index] ?? [];
        return (
          <WorkModels
            key={entry.kind}
            title={entry.title}
            models={models.map(labels)}
            canAdd={lists && models.length < MODELS_MAX}
            onOpen={(at) => void open({ kind: entry.kind, at })}
            onMove={(at, moveTo) => set({ work: { kind: entry.kind, at, moveTo } })}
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
          place === null || adds || opened.length < 2 ? undefined : (
            <SheetAction
              icon="trash"
              label="Remove"
              onPress={() => {
                close();
                set({ work: { kind: place.kind, at: place.at, remove: true } });
              }}
            />
          )
        }
      />
    </>
  );
}

type ModelLabel = { icon: string; agentName: string; label: string; status: string | null };

/** A kind of work: its title, then the models in the order they are used. */
function WorkModels({
  title,
  models,
  canAdd,
  onOpen,
  onMove,
}: {
  title: string;
  models: ModelLabel[];
  canAdd: boolean;
  /** The model at this place; the one after the last adds one. */
  onOpen: (at: number) => void;
  onMove: (from: number, to: number) => void;
}) {
  const styles = useSettingsStyles();
  const row = useRowStyle();
  const P = useTranscriptTheme();
  const [drag, setDrag] = useState<{ at: number; dy: number } | null>(null);
  const several = models.length > 1;
  const centers = useRef<number[]>([]);
  const move = (from: number, to: number): void => {
    if (to !== from && to >= 0 && to < models.length) onMove(from, to);
  };
  return (
    <SettingsSearchAnchor label={title}>
      <View style={[row, local.heading]}>
        <Text style={[styles.labelText, local.title]}>{title}</Text>
        {canAdd ? <SheetAction icon="plus" label="Add model" onPress={() => onOpen(models.length)} /> : null}
      </View>
      {models.length === 0 && !canAdd ? (
        <View style={local.model}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${t(title)}, ${t('Automatic')}`}
            onPress={() => onOpen(0)}
            style={({ pressed }) => [local.pick, local.single, pressed && styles.rowPressed]}
          >
            <Text style={[styles.value, local.pickText]}>Automatic</Text>
            <Chevron down />
          </Pressable>
        </View>
      ) : null}
      {models.map((model, at) => {
        const Icon = AGENT_ICONS[model.icon];
        const held = drag?.at === at;
        return (
          <View
            key={`${model.icon}:${model.label}:${at}`}
            onLayout={({ nativeEvent: { layout } }) => {
              centers.current[at] = layout.y + layout.height / 2;
            }}
            style={[
              local.model,
              at > 0 && styles.groupedLine,
              held ? { transform: [{ translateY: drag.dy }], zIndex: 2, backgroundColor: P.menu, borderRadius: 10 } : null,
            ]}
          >
            {several ? (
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
                  // Status text can wrap. Drop on the closest row, using its actual height.
                  const y = centers.current[at] + dy;
                  const distance = (i: number) => Math.abs(centers.current[i] - y);
                  move(at, models.reduce((best, _, i) => distance(i) < distance(best) ? i : best, at));
                }}
                onCancel={() => setDrag(null)}
              />
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={[t(title), model.agentName, model.label, model.status].filter(Boolean).join(', ')}
              accessibilityHint="Opens the choices"
              onPress={() => onOpen(at)}
              style={({ pressed }) => [local.pick, !several && local.single, pressed ? styles.rowPressed : null]}
            >
              {Icon === undefined ? null : (
                <Icon size={16} color={model.status ? P.muted : agentAccent(model.icon, P.light)} />
              )}
              <View style={local.pickText}>
                <Text style={[styles.value, { color: model.status ? P.muted : P.foreground }]} numberOfLines={1}>
                  {model.label}
                </Text>
                {model.status ? <Text style={[local.status, { color: P.muted }]}>{model.status}</Text> : null}
              </View>
              <Chevron down />
            </Pressable>
          </View>
        );
      })}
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
  heading: { paddingVertical: 0, paddingRight: 0 },
  title: { fontWeight: '600' },
  model: { flexDirection: 'row', alignItems: 'center' },
  single: { paddingLeft: 12 },
  pick: {
    flex: 1,
    minWidth: 0,
    minHeight: 48,
    paddingVertical: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingRight: 12,
    borderRadius: 10,
  },
  pickText: { flex: 1, minWidth: 0, gap: 2 },
  status: { fontSize: 12 },
  action: {
    maxWidth: '55%',
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    borderRadius: 10,
  },
  actionText: { flexShrink: 1, fontSize: 14 },
});
