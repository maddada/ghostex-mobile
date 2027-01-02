/**
 * The Thread models rows: each kind of work with the models its threads start on, and the sheet with the rest of it
 * (its name and when it counts, another provider than the work, which model it starts with, the computer). Settings ›
 * Coordinators (CoordinatorsPage.tsx) and a coordinator's Control panel (coordinators/control-panel/ModelsPage.tsx)
 * show the same ones: the owner says what to show and saves what `onChange` says.
 *
 * A model is picked in the chat's model sheet (`ModelMenuSheet.tsx`), which the computer projects over the agents that
 * can start threads (`/api/coordinatorWorkMenu`, server/src/server/coordinator_work_menu.rs in the main repo). It only
 * answers the pick (`draft`): the owner saves the whole kind. A computer from before own kinds saves it itself and
 * answers its page.
 *
 * CDXC:Coordinators 2026-12-08 SEE-ALSO: the user's decision ("show this picker everywhere in settings we show
 * ability to pick a model ... no need for 2 dropdowns") is in server/src/server/coordinator_work_menu.rs (main repo);
 * what a kind of work has is CDXC:Coordinators 2027-01-02 DECISION in server/src/coordinators/kinds.rs.
 *
 * CDXC:Coordinators 2027-01-02 DECISION: The look the user picked for the computer's rows (Q4261 "Title on top, models
 * across the full width", Q4262 "Grey, with No room", and on 2 January "please don't show me like the design you're
 * showing here ... let's use the newest designs please"): Add model stands at the right of every title, the models are
 * the lines of one full-width list below it, also a single one, and a model with no room is grey and says until when.
 * Supersedes the phone's rows of 1 January (GitHub discussion #3600: "then" before the further models, a single model
 * beside its title, Add another model in the sheet). Kept from them: below each other, in the order they are used in,
 * reordered with a hold and a drag.
 * SEE-ALSO: apps/desktop/src/app/window/work_kinds.rs (the computer's rows).
 */

import { useCallback, useRef, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import { openAgentClisScreen } from '../../agents/missingAgent';
import { AGENT_ICONS } from '../../assets/agentIcons.generated';
import { agentAccent } from '../../chat/native/composer/agentColors';
import { ComputerChoiceRow, type ComputerChoices } from '../../chat/native/composer/ComputerChoiceRow';
import { Glyph } from '../../chat/native/composer/icons';
import type { JsonRecord } from '../../chat/native/composer/json';
import { ModelMenuSheet } from '../../chat/native/composer/ModelMenuSheet';
import { Sheet } from '../../chat/native/composer/Sheet';
import { useTranscriptTheme } from '../../chat/native/transcript/theme';
import type { UserAction } from '../../chat/rust/actions';
import type { RpcAnswer } from '../../chat/rust/transport';
import Chevron from '../../components/common/Chevron';
import { ReorderHandle } from '../../components/common/ReorderHandle';
import {
  agentName,
  fixedKind,
  kindNotes,
  kindTitle,
  kindWord,
  MODELS_MAX,
  moved,
  noRoomWords,
  pickLabel,
  sameModel,
  type KindRow,
  type NoRoom,
  type WorkKind,
  type WorkPick,
} from '../../coordinators/workKinds';
import { t } from '../../i18n';
import { fill } from '../../i18n/fill';
import type { MachineConnectionTarget } from '../../machines/credentials';
import { useHour24 } from '../../time/clock';
import { favorites, toggleFavorite } from './AutopilotSupervisorRows';
import { modelPickerOpened } from './modelPickerOpened';
import { SettingsSearchAnchor } from './search/SettingsSearchAnchor';
import { SegmentedRow, SettingsGroup, ToggleRow, useSettingsStyles } from './SettingsControls';

export type WorkKindsChange =
  /** A kind as it should be now, whole; without an `id` a new one in Settings. `work` is the same for an older computer. */
  | { type: 'put'; kind: WorkKind; work?: Record<string, unknown> }
  | { type: 'remove'; id: string }
  /** A Control panel's row goes back to Settings. */
  | { type: 'useSettings'; id: string }
  /** An older computer saved the pick and answered its page. */
  | { type: 'page'; page: unknown };

type Place = { inSheet: boolean; id: string; at: number };
type MenuView = { tab: string | null; query: string; legacyOpen: boolean };
type Editing = { id: string; fresh: WorkKind | null };
type Agent = { agentId: string; icon?: string };

type Props = {
  machine: MachineConnectionTarget;
  rows: readonly KindRow[];
  agents: readonly Agent[];
  /** The models that new threads skip now. */
  noRoom?: readonly NoRoom[] | undefined;
  /** The computers a kind can be given to. */
  computers: ComputerChoices;
  /** In a coordinator's Control panel. */
  panel?: boolean;
  /** The computer's Ghostex knows own kinds, and several models for one. */
  ownKinds: boolean;
  lists: boolean;
  disabled?: boolean;
  call: (method: string, params: Record<string, unknown>) => Promise<RpcAnswer>;
  onChange: (change: WorkKindsChange) => void;
  onError: (message: string) => void;
  /** The model sheet's button to the agents' settings: whatever covers the app closes first. */
  onLeave?: () => void;
  /** Drawn under the rows, left of Add kind of work. */
  footer?: ReactNode;
};

export function CoordinatorWorkKinds({
  machine,
  rows,
  agents,
  noRoom,
  computers,
  panel = false,
  ownKinds,
  lists,
  disabled = false,
  call,
  onChange,
  onError,
  onLeave,
  footer,
}: Props) {
  useHour24();
  const P = useTranscriptTheme();
  const styles = useSettingsStyles();
  const [editing, setEditing] = useState<Editing | null>(null);
  const [name, setName] = useState('');
  const [when, setWhen] = useState('');
  const [place, setPlace] = useState<Place | null>(null);
  const [menu, setMenu] = useState<JsonRecord | null>(null);
  const view = useRef<MenuView>({ tab: null, query: '', legacyOpen: false });
  /** The model the open sheet is on, also right after a pick that is still being saved. */
  const from = useRef<WorkPick | null>(null);
  /** Only the latest menu read lands. */
  const reads = useRef(0);
  /** The tab the computer was told is open (`modelPickerOpened`). */
  const told = useRef<string | null>(null);

  const rowOf = (id: string): KindRow | undefined =>
    editing?.fresh?.id === id
      ? { kind: editing.fresh, only: panel, changed: false }
      : rows.find((row) => row.kind.id === id);
  const modelsOf = (id: string): WorkPick[] => rowOf(id)?.kind.models ?? [];

  /** Changes one kind; one that is being added stays here until its sheet closes. */
  const change = (id: string, patch: Partial<WorkKind>, work?: Record<string, unknown>): void => {
    if (disabled) return;
    if (editing?.fresh?.id === id) {
      setEditing({ id, fresh: { ...editing.fresh, ...patch } });
      return;
    }
    const row = rowOf(id);
    if (row !== undefined)
      onChange({ type: 'put', kind: { ...row.kind, ...patch }, ...(work === undefined ? {} : { work }) });
  };

  const params = async (op: string, which: Place) => ({
    op,
    kind: kindWord(which.id),
    at: which.at,
    draft: true,
    from: from.current,
    tab: view.current.tab,
    query: view.current.query,
    legacyOpen: view.current.legacyOpen,
    favorites: await favorites(),
  });
  const rpc = async (request: Record<string, unknown>): Promise<JsonRecord | null> => {
    const answer = await call('coordinatorWorkMenu', request);
    if (answer.error !== null) throw new Error(answer.error.message);
    return answer.result as JsonRecord | null;
  };

  /** The latest `read`, for the read that runs once the computer has the agent's new list. */
  const readRef = useRef<(which: Place) => Promise<boolean>>(async () => false);
  const read = async (which: Place): Promise<boolean> => {
    const id = ++reads.current;
    try {
      const answer = await rpc(await params('menu', which));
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
  };
  readRef.current = read;

  const open = async (which: Place): Promise<void> => {
    if (disabled) return;
    view.current = { tab: null, query: '', legacyOpen: false };
    told.current = null;
    from.current = modelsOf(which.id)[which.at] ?? null;
    // The sheet closes itself without a menu, so it opens once the first one is in.
    if (await read(which)) setPlace(which);
  };
  const close = useCallback(() => {
    setPlace(null);
    setMenu(null);
    told.current = null;
    reads.current += 1;
  }, []);

  /** Reads the row as it is when the answer arrives, not as it was when the sheet opened. */
  const putModel = (which: Place, pick: WorkPick): boolean => {
    const models = modelsOf(which.id);
    if (models.some((other, at) => at !== which.at && sameModel(other, pick))) {
      onError(t('{model} is already in this list.').replace('{model}', () => pickLabel(pick)));
      return false;
    }
    change(which.id, {
      models: which.at < models.length ? models.map((old, at) => (at === which.at ? pick : old)) : [...models, pick],
    });
    return true;
  };
  const putModelRef = useRef(putModel);
  putModelRef.current = putModel;

  const pick = async (which: Place, sent: Record<string, unknown>, closes: boolean): Promise<void> => {
    const request = await params('pick', which);
    if (closes) close();
    try {
      const answer = await rpc({ ...request, ...sent });
      const picked = answer?.pick as WorkPick | undefined;
      if (answer?.page !== null && typeof answer?.page === 'object') onChange({ type: 'page', page: answer.page });
      else if (picked !== undefined && putModelRef.current(which, picked)) from.current = picked;
      if (!closes) await read(which);
    } catch (error) {
      onError(error instanceof Error ? error.message : String(error));
    }
  };

  const dispatch = (action: UserAction): void => {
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
        setEditing(null);
        onLeave?.();
        openAgentClisScreen(machine.id);
        return;
      default:
        return;
    }
  };

  const edit = (row: KindRow): void => {
    setName(row.kind.name);
    setWhen(row.kind.when ?? '');
    setEditing({ id: row.kind.id, fresh: null });
  };
  const addKind = (): void => {
    const first = rows.find((row) => row.kind.id === 'hard')?.kind.models[0];
    const id = `kind-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    setName('');
    setWhen('');
    setEditing({
      id,
      fresh: {
        id,
        name: '',
        when: '',
        models: first === undefined ? [] : [first],
        otherProvider: false,
        mostLeft: false,
        computer: '',
        ...(panel ? { only: true } : {}),
      },
    });
  };
  /** Done, a tap beside the sheet or a swipe down: saves what was typed, and the new kind when it has a name. */
  const closeSheet = (): void => {
    if (editing === null) return;
    const row = rowOf(editing.id);
    setEditing(null);
    if (row === undefined || fixedKind(editing.id) !== undefined) return;
    const shared = panel && !row.only;
    const typed = {
      // An emptied name stays what it was.
      name: shared || name.trim() === '' ? row.kind.name : name.trim(),
      when: when.trim(),
    };
    if (editing.fresh !== null) {
      if (typed.name === '') return;
      const { id, ...kind } = { ...editing.fresh, ...typed };
      // Settings gives it its own id.
      onChange({ type: 'put', kind: (panel ? { ...kind, id } : kind) as WorkKind });
    } else if (typed.name !== row.kind.name || typed.when !== (row.kind.when ?? '')) {
      onChange({ type: 'put', kind: { ...row.kind, ...typed } });
    }
  };

  const here = (row: KindRow): ReactNode =>
    !panel ? null : row.only ? (
      <HereLine />
    ) : row.changed ? (
      <HereLine
        settings={row.settings}
        onUseSettings={() => {
          if (disabled) return;
          setEditing(null);
          onChange({ type: 'useSettings', id: row.kind.id });
        }}
      />
    ) : null;
  const addModel = (row: KindRow, inSheet: boolean): ReactNode =>
    lists && row.kind.models.length < MODELS_MAX && row.kind.unused !== true ? (
      <TextAction
        icon="plus"
        label="Add model"
        disabled={disabled}
        onPress={() => void open({ inSheet, id: row.kind.id, at: row.kind.models.length })}
      />
    ) : null;
  const models = (row: KindRow, inSheet: boolean): ReactNode => (
    <ModelLines
      title={kindTitle(row.kind)}
      lists={lists}
      kind={row.kind}
      agents={agents}
      noRoom={noRoom}
      disabled={disabled}
      onOpen={(at) => void open({ inSheet, id: row.kind.id, at })}
      onMove={(at, moveTo) =>
        change(
          row.kind.id,
          { models: moved(row.kind.models, at, moveTo) },
          { kind: kindWord(row.kind.id), at, moveTo },
        )
      }
    />
  );

  /** The models of the kind the open model sheet is for. */
  const opened = place === null ? [] : modelsOf(place.id);
  const adds = lists && place !== null && place.at >= opened.length;
  const modelSheet = (inSheet: boolean) => (
    <ModelMenuSheet
      menu={menu}
      visible={place !== null && place.inSheet === inSheet}
      ownProvider=""
      onClose={close}
      dispatch={dispatch}
      applyLabel={adds ? 'Add this model' : 'Use this model'}
      footer={
        place === null || adds || opened.length < 2 ? undefined : (
          <View style={local.sheetAction}>
            <TextAction
              icon="trash"
              label="Remove"
              onPress={() => {
                close();
                change(
                  place.id,
                  { models: opened.filter((_, at) => at !== place.at) },
                  { kind: kindWord(place.id), at: place.at, remove: true },
                );
              }}
            />
          </View>
        )
      }
    />
  );

  const edited = editing === null ? undefined : rowOf(editing.id);
  return (
    <>
      <SettingsGroup>
        {rows.map((row) => {
          const { kind } = row;
          const title = kindTitle(kind);
          return (
            <SettingsSearchAnchor key={kind.id} label={title}>
              <View style={[styles.labelledControl, styles.groupedLine, local.kind]}>
                <View style={local.titleLine}>
                  <Pressable
                    accessibilityRole={ownKinds ? 'button' : 'header'}
                    accessibilityLabel={title}
                    accessibilityHint={ownKinds ? t('Opens this kind of work') : undefined}
                    disabled={!ownKinds || disabled}
                    onPress={() => edit(row)}
                    style={({ pressed }) => [local.title, pressed ? { opacity: 0.6 } : null]}
                  >
                    <Text style={[styles.labelText, kind.unused === true ? { color: P.muted } : null]}>{title}</Text>
                    {ownKinds ? <Glyph name="pencil" size={14} color={P.muted} /> : null}
                  </Pressable>
                  {addModel(row, false)}
                </View>
                <Notes notes={kindNotes(kind, computers)} />
                {here(row)}
                {kind.unused === true ? null : models(row, false)}
              </View>
            </SettingsSearchAnchor>
          );
        })}
      </SettingsGroup>
      {ownKinds || footer !== undefined ? (
        <View style={local.footer}>
          {footer}
          {ownKinds ? (
            <View style={local.end}>
              <TextAction icon="plus" label="Add kind of work" disabled={disabled} onPress={addKind} />
            </View>
          ) : null}
        </View>
      ) : null}
      {modelSheet(false)}
      <Sheet
        visible={edited !== undefined}
        title={
          edited === undefined ? '' : editing?.fresh != null ? t('New kind of work') : kindTitle(edited.kind)
        }
        maxHeight="90%"
        onClose={closeSheet}
        nested={modelSheet(true)}
      >
        {edited === undefined ? null : (
          // Android's windows are outside the app's own gesture root.
          <GestureHandlerRootView style={local.sheet}>
            <ScrollView
              keyboardShouldPersistTaps="handled"
              alwaysBounceVertical={false}
              contentContainerStyle={local.sheetBody}
            >
              {editing?.fresh == null ? here(edited) : null}
              <KindFields
                row={edited}
                panel={panel}
                name={name}
                when={when}
                onName={setName}
                onWhen={setWhen}
                computers={computers}
                models={
                  <View style={[styles.labelledControl, styles.groupedLine, local.kind]}>
                    <View style={local.titleLine}>
                      <Text style={[styles.labelText, local.title]}>{t('Models')}</Text>
                      {addModel(edited, true)}
                    </View>
                    {models(edited, true)}
                  </View>
                }
                onChange={(patch) => change(edited.kind.id, patch)}
              />
              <View style={local.footer}>
                {fixedKind(edited.kind.id) === undefined && editing?.fresh == null && (!panel || edited.only) ? (
                  <TextAction
                    icon="trash"
                    label="Remove"
                    disabled={disabled}
                    onPress={() => {
                      setEditing(null);
                      onChange({ type: 'remove', id: edited.kind.id });
                    }}
                  />
                ) : null}
                <View style={local.end}>
                  <TextAction
                    label="Done"
                    disabled={editing?.fresh != null && name.trim() === ''}
                    onPress={closeSheet}
                  />
                </View>
              </View>
            </ScrollView>
          </GestureHandlerRootView>
        )}
      </Sheet>
    </>
  );
}

/** What the sheet of a kind has beside its models. */
function KindFields({
  row,
  panel,
  name,
  when,
  onName,
  onWhen,
  computers,
  models,
  onChange,
}: {
  row: KindRow;
  panel: boolean;
  name: string;
  when: string;
  onName: (name: string) => void;
  onWhen: (when: string) => void;
  computers: Props['computers'];
  models: ReactNode;
  onChange: (patch: Partial<WorkKind>) => void;
}) {
  const styles = useSettingsStyles();
  const P = useTranscriptTheme();
  const { kind } = row;
  const own = fixedKind(kind.id) === undefined;
  // Of a kind from Settings a Control panel changes everything but the name.
  const shared = panel && !row.only;
  const computer = kind.computer ?? '';
  const field = (label: string, value: string, onType: (next: string) => void, placeholder: string) => (
    <View style={[styles.labelledControl, styles.groupedLine]}>
      <Text style={styles.labelText}>{t(label)}</Text>
      <TextInput
        accessibilityLabel={t(label)}
        value={value}
        onChangeText={onType}
        placeholder={t(placeholder)}
        placeholderTextColor={P.muted}
        style={[styles.input, local.input]}
      />
    </View>
  );
  return (
    <SettingsGroup>
      {own && shared ? (
        <ToggleRow
          label="Use in this coordinator"
          value={kind.unused !== true}
          onValueChange={(on) => onChange({ unused: !on })}
        />
      ) : null}
      {own && !shared ? field('Name', name, onName, 'Name') : null}
      {own ? field('When', when, onWhen, 'What the work is about') : null}
      {models}
      {own ? (
        <ToggleRow
          label="Another provider than the work"
          help="Skips models of the provider that did the work."
          value={kind.otherProvider === true}
          onValueChange={(on) => onChange({ otherProvider: on })}
        />
      ) : null}
      {kind.models.length > 1 ? (
        <SegmentedRow
          label="Start with"
          options={[
            { value: 'first', label: 'First with room' },
            { value: 'mostLeft', label: 'Most left to use' },
          ]}
          value={kind.mostLeft === true ? 'mostLeft' : 'first'}
          onChange={(next) => onChange({ mostLeft: next === 'mostLeft' })}
        />
      ) : null}
      {computers.length > 1 || computer !== '' ? (
        <ComputerChoiceRow choices={computers} value={computer} onChange={(next) => onChange({ computer: next })} />
      ) : null}
    </SettingsGroup>
  );
}

function Notes({ notes }: { notes: string[] }) {
  const styles = useSettingsStyles();
  return notes.length === 0 ? null : (
    <View style={local.notes}>
      {notes.map((note) => (
        <Text key={note} style={[styles.linkDescription, local.note]} numberOfLines={2}>
          {note}
        </Text>
      ))}
    </View>
  );
}

/**
 * How a Control panel's row stands to Settings: "Changed here" with what Settings says (`settings`) and its way back, or
 * "Only in this coordinator". A row without it follows Settings.
 */
export function HereLine({ settings, onUseSettings }: { settings?: string | undefined; onUseSettings?: () => void }) {
  const P = useTranscriptTheme();
  return (
    <View style={local.here}>
      <View style={[local.dot, { backgroundColor: P.foreground }]} />
      <Text style={[local.hereText, { color: P.foreground }]}>
        {t(onUseSettings === undefined ? 'Only in this coordinator' : 'Changed here')}
      </Text>
      {settings === undefined ? null : (
        <Text style={[local.hereText, { color: P.muted }]}>{fill('Settings: {value}', { value: settings })}</Text>
      )}
      {onUseSettings === undefined ? null : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('Use Settings')}
          // Little upwards: the row it belongs to is right above it, and a tap there must not undo the change.
          hitSlop={{ top: 2, bottom: 12, left: 8, right: 12 }}
          onPress={onUseSettings}
          style={({ pressed }) => [local.back, pressed ? { opacity: 0.6 } : null]}
        >
          <Glyph name="arrow-back-up" size={14} color={P.muted} />
          <Text style={[local.hereText, { color: P.muted }]}>{t('Use Settings')}</Text>
        </Pressable>
      )}
    </View>
  );
}

/** A kind's models as the lines of one list, in the order they are used in. */
function ModelLines({
  title,
  lists,
  kind,
  agents,
  noRoom,
  disabled,
  onOpen,
  onMove,
}: {
  title: string;
  lists: boolean;
  kind: WorkKind;
  agents: readonly Agent[];
  noRoom: readonly NoRoom[] | undefined;
  disabled: boolean;
  onOpen: (at: number) => void;
  onMove: (from: number, to: number) => void;
}) {
  const styles = useSettingsStyles();
  const P = useTranscriptTheme();
  const [drag, setDrag] = useState<{ at: number; dy: number } | null>(null);
  const centers = useRef<number[]>([]);
  const { models } = kind;
  // Where the one with the most left goes first, the order says nothing.
  const grips = models.length > 1 && kind.mostLeft !== true && !disabled;
  const move = (from: number, to: number): void => {
    if (to !== from && to >= 0 && to < models.length) onMove(from, to);
  };
  const line = { borderColor: P.ink(0.12) };
  if (models.length === 0) {
    if (lists) return null;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${title}, ${t('Automatic')}`}
        disabled={disabled}
        onPress={() => onOpen(0)}
        style={({ pressed }) => [local.pick, local.pickAlone, pressed && styles.rowPressed]}
      >
        <Text style={[styles.value, local.words]}>{t('Automatic')}</Text>
        <Chevron down />
      </Pressable>
    );
  }
  return (
    <View style={[local.list, line]}>
      {models.map((model, at) => {
        const icon = agents.find((agent) => agent.agentId === model.agent)?.icon || model.agent;
        const Icon = AGENT_ICONS[icon];
        const label = pickLabel(model);
        const full = noRoomWords(noRoom, model);
        const held = drag?.at === at;
        return (
          <View
            key={`${model.agent}:${model.model}:${model.effort}`}
            onLayout={({ nativeEvent: { layout } }) => {
              centers.current[at] = layout.y + layout.height / 2;
            }}
            style={[
              local.model,
              at === 0 ? null : [local.nextModel, line],
              held ? { transform: [{ translateY: drag.dy }], zIndex: 2, backgroundColor: P.menu, borderRadius: 8 } : null,
            ]}
          >
            {grips ? (
              <ReorderHandle
                label={t('Move {model}, place {place} of {count}')
                  .replace('{model}', () => label)
                  .replace('{place}', String(at + 1))
                  .replace('{count}', String(models.length))}
                color={P.muted}
                onAccessibilityAction={(event) =>
                  move(at, event.nativeEvent.actionName === 'moveUp' ? at - 1 : at + 1)
                }
                onLift={() => setDrag({ at, dy: 0 })}
                onMove={(dy) => setDrag({ at, dy })}
                onDrop={(dy) => {
                  setDrag(null);
                  // The status can wrap, so use the actual centers of the rows.
                  const y = centers.current[at] + dy;
                  const distance = (i: number) => Math.abs(centers.current[i] - y);
                  move(at, models.reduce((best, _, i) => distance(i) < distance(best) ? i : best, at));
                }}
                onCancel={() => setDrag(null)}
              />
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={[title, agentName(model.agentLabel ?? model.agent), label, full]
                .filter(Boolean)
                .join(', ')}
              accessibilityHint="Opens the choices"
              disabled={disabled}
              onPress={() => onOpen(at)}
              style={({ pressed }) => [local.pick, grips ? null : local.pickAlone, pressed ? styles.rowPressed : null]}
            >
              {Icon === undefined ? null : (
                <View style={full === null ? null : local.noRoom}>
                  <Icon size={16} color={agentAccent(icon, P.light)} />
                </View>
              )}
              <View style={local.words}>
                <Text
                  style={[local.pickText, { color: full === null ? P.foreground : P.muted }]}
                  numberOfLines={1}
                >
                  {label}
                </Text>
                {full === null ? null : (
                  <Text style={styles.linkDescription}>
                    {full}
                  </Text>
                )}
              </View>
              <Chevron down />
            </Pressable>
          </View>
        );
      })}
    </View>
  );
}

export function TextAction({
  icon,
  label,
  disabled = false,
  onPress,
}: {
  icon?: 'plus' | 'trash' | 'eye';
  label: string;
  disabled?: boolean;
  onPress: () => void;
}) {
  const P = useTranscriptTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t(label)}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={6}
      style={({ pressed }) => [
        local.action,
        { backgroundColor: P.ink(pressed ? 0.12 : 0.06) },
        disabled ? { opacity: 0.5 } : null,
      ]}
    >
      {icon === undefined ? null : <Glyph name={icon} size={14} color={P.foreground} />}
      <Text style={[local.actionText, { color: P.foreground }]}>{t(label)}</Text>
    </Pressable>
  );
}

const local = StyleSheet.create({
  kind: { gap: 4 },
  titleLine: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 32 },
  title: { flex: 1, minWidth: 0, minHeight: 32, flexDirection: 'row', alignItems: 'center', gap: 8 },
  notes: { gap: 2 },
  note: { fontSize: 13, lineHeight: 18 },
  here: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, minHeight: 22 },
  hereText: { fontSize: 13, lineHeight: 18 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  back: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  list: { marginTop: 4, borderWidth: StyleSheet.hairlineWidth, borderRadius: 8 },
  model: { flexDirection: 'row', alignItems: 'center' },
  nextModel: { borderTopWidth: StyleSheet.hairlineWidth },
  pick: {
    flex: 1,
    minWidth: 0,
    minHeight: 48,
    paddingVertical: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingRight: 10,
    borderRadius: 8,
  },
  pickAlone: { paddingLeft: 12 },
  noRoom: { opacity: 0.45 },
  words: { flex: 1, minWidth: 0 },
  pickText: { fontSize: 14, lineHeight: 19 },
  footer: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10 },
  // As wide as what is left: the button's widest is a share of this.
  end: { flexGrow: 1, alignItems: 'flex-end' },
  action: {
    maxWidth: '55%',
    minHeight: 32,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    borderRadius: 16,
  },
  actionText: { flexShrink: 1, fontSize: 14 },
  sheet: { flexShrink: 1 },
  sheetBody: { paddingHorizontal: 12, paddingBottom: 12, gap: 12 },
  sheetAction: { alignItems: 'flex-start', paddingHorizontal: 16, paddingTop: 8 },
  input: { fontSize: 16 },
});
