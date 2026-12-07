/**
 * Settings › Coordinators: the computer's Settings › Coordinators for one computer (the setup is each computer's own:
 * its gxserver keeps it and every coordinator there starts threads from it). Read and saved through that computer's
 * `/api/readCoordinatorSettings`, `/api/setCoordinatorSettings` and `/api/tellCoordinatorReread`
 * (server/src/coordinators/settings.rs); the overrides through `/api/readCoordinatorPlaybook` and
 * `/api/setCoordinatorPlaybook` (server/src/coordinators/playbook.rs). A computer whose Ghostex predates the page
 * answers none of them, so the page shows one card asking to update it; a coordinator's View playbook sheet keeps
 * working there.
 *
 * CDXC:Coordinators 2026-12-05 DECISION: User: "YES to a phone Coordinators screen": the same sections and behaviour
 * as the computer's Settings › Coordinators (Q401 to Q405), leaving out what a phone cannot do (opening a page on the
 * computer, the board's layout, which is a desktop button).
 * SEE-ALSO: apps/desktop/src/app/window/settings_modal/tabs/coordinators.rs (the desktop page, its effort window and
 * its words).
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { chatMachineLink, unreachableMessage } from '../../chat/rust/machine-link';
import {
  isMachineEnabled,
  machineDisplayLabel,
  machineName,
  useMachinesStore,
  type MachineRecord,
} from '../../machines/store';
import PromptDialog from '../../components/common/PromptDialog';
import { GhostexRadii } from '../../theme/palette';
import { useAppearance } from '../../theme/useAppearance';
import CoordinatorPlaybookSheet from '../sessions-screen/CoordinatorPlaybookSheet';
import { SettingsSection } from './SectionBoundary';
import {
  Caption,
  LinkRow,
  NoticeCard,
  PickerRow,
  SectionHeader,
  SegmentedRow,
  SettingsScreenLayout,
  ToggleRow,
  useSettingsStyles,
} from './SettingsControls';

const CALL_TIMEOUT_MS = 15_000;
/** The agent and model of a Thread models pick, as the desktop joins them. */
const PICK_SEPARATOR = '\u001f';
/** The kinds of work: the setup's key, what the page sends, the row's title. */
const KINDS = [
  { key: 'large', kind: 'large', title: 'Large and complex work' },
  { key: 'hard', kind: 'focused', title: 'Hard, focused work' },
  { key: 'simple', kind: 'simple', title: 'Simple work' },
] as const;
/** Three effort levels per row, starting at Medium for large work and Low for the others. */
const EFFORT_WINDOW = 3;
/** Above XHigh: shown only when it is the pick (the desktop's "Every effort level" is that computer's own). */
const ABOVE_XHIGH = new Set(['max', 'ultra', 'ultrathink']);
const WEEKLY_CAPS = [70, 80, 85, 90, 95];

type WorkPick = { agent: string; model: string; effort: string };
type Agent = {
  agentId: string;
  name: string;
  models: { value: string; label: string; efforts?: { value: string; label: string }[] }[];
};
type Coordinator = {
  projectId: string;
  sessionId: string;
  title: string;
  project: string;
  rules?: { state?: string; since?: string | null };
  /** The coordinator's version (`2.1`); a computer from before 2026-12-07 answers none. */
  version?: string;
};
type View_ = {
  setup: {
    work: Partial<Record<'large' | 'hard' | 'simple', WorkPick>>;
    lowUsage?: { choice?: string; otherAgent?: string };
    weeklyCap?: number | null;
  };
  agents: Agent[];
  computers: { name: string; local?: boolean; allowed?: boolean }[];
  coordinators: Coordinator[];
  /** "Use Coordinator v2" on that computer; a computer from before 2026-12-07 answers none. */
  useCoordinatorV2?: boolean;
};
type Answer<T> = { result: T | null; error: string | null; outdated: boolean };

/** "Claude" for "Claude CLI". */
function agentName(name: string): string {
  return name.endsWith(' CLI') ? name.slice(0, -4) : name;
}

async function call<T>(machine: MachineRecord, method: string, params: Record<string, unknown>): Promise<Answer<T>> {
  try {
    const answer = await chatMachineLink(machine).rpc(method, params, CALL_TIMEOUT_MS);
    if (answer.error !== null) {
      const outdated = /unknown|not a gxserver|no gxserver endpoint/i.test(answer.error.message);
      return { result: null, error: answer.error.message, outdated };
    }
    return { result: answer.result as T, error: null, outdated: false };
  } catch (error) {
    return {
      result: null,
      error: error instanceof Error ? error.message : unreachableMessage(machineName(machine)),
      outdated: false,
    };
  }
}

/** The efforts a row shows: three, moved along to keep the picked one in view. */
function effortOptions(agents: Agent[], pick: WorkPick | undefined, index: number) {
  const model = agents
    .find((agent) => agent.agentId === pick?.agent)
    ?.models.find((entry) => entry.value === pick?.model);
  const efforts = (model?.efforts ?? []).filter(
    (effort) => !ABOVE_XHIGH.has(effort.value) || effort.value === pick?.effort,
  );
  if (efforts.length <= EFFORT_WINDOW) return efforts;
  const first = index === 0 ? 'medium' : 'low';
  let start = Math.max(
    0,
    efforts.findIndex((effort) => effort.value === first),
  );
  const picked = efforts.findIndex((effort) => effort.value === pick?.effort);
  if (picked >= 0 && picked < start) start = picked;
  else if (picked >= start + EFFORT_WINDOW) start = picked + 1 - EFFORT_WINDOW;
  start = Math.min(start, efforts.length - EFFORT_WINDOW);
  return efforts.slice(start, start + EFFORT_WINDOW);
}

/** "Dec 4" for a rules change. */
function day(since: string | null | undefined): string | null {
  if (!since) return null;
  const date = new Date(since);
  return Number.isNaN(date.getTime()) ? null : date.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function rulesLine(coordinator: Coordinator): string {
  const version = coordinator.version ? `Coordinator ${coordinator.version} · ` : '';
  const state = coordinator.rules?.state ?? 'current';
  if (state === 'current') return `${version}Rules up to date`;
  if (state === 'unread') return `${version}Has not read its rules yet`;
  const changed = day(coordinator.rules?.since);
  return `${version}${changed === null ? 'Rules changed, not read yet' : `Rules changed ${changed}, not read yet`}`;
}

/**
 * Turns "Use Coordinator v2" on or off on that computer: a key of its settings file, saved the way the phone's other
 * computer settings are (`updateSettingsPatch`). Answers null when it was saved, else why not.
 *
 * CDXC:Coordinators 2026-12-07 SEE-ALSO: the user's "Use Coordinator v2" decision is on `new_coordinator_generation`
 * in server/src/coordinators/versions.rs (main repo); gxserver answers the switch as `useCoordinatorV2`.
 */
async function saveUseCoordinatorV2(machine: MachineRecord, on: boolean): Promise<string | null> {
  try {
    const answer = await chatMachineLink(machine).rpc(
      'dispatchRendererCommand',
      {
        action: 'updateSettingsPatch',
        payload: { patch: { coordinatorUseV2: on }, source: 'mobile:coordinatorUseV2' },
      },
      CALL_TIMEOUT_MS,
    );
    return answer.error === null ? null : answer.error.message;
  } catch (error) {
    return error instanceof Error ? error.message : unreachableMessage(machineName(machine));
  }
}

type PlaybookSection = {
  id: string;
  heading: string;
  text: string;
  overridden?: boolean;
  defaultChanged?: boolean;
  orphaned?: boolean;
};
type PlaybookView = {
  overrides?: { text?: string };
  sections?: PlaybookSection[];
  oldCopies?: unknown[];
};

/** Status line for one named `## ` playbook section override. */
function sectionStatusLine(section: PlaybookSection): string {
  if (section.orphaned) return 'Removed upstream · Clear text to remove';
  if (section.overridden && section.defaultChanged) return 'Overridden · Default updated upstream';
  if (section.overridden) return 'Overridden (all projects)';
  return 'Shipped default';
}

/** The overrides summary, matching desktop `orchestrator_playbook.rs`. */
function overridesLine(playbook: PlaybookView | null): string {
  if (playbook === null) return 'Reading…';
  if ((playbook.oldCopies ?? []).length > 0) return 'Old edited playbook in use';
  const sections = playbook.sections ?? [];
  const overridden = sections.filter((section) => section.overridden);
  const updated = overridden.some((section) => section.defaultChanged) ? ' (update available)' : '';
  const first = (playbook.overrides?.text ?? '')
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  if (overridden.length === 0) return first ?? 'No overrides';
  const countText = overridden.length === 1 ? '1 section' : `${overridden.length} sections`;
  return first ? `${countText} · ${first}` : `${countText} overridden${updated}`;
}

export default function CoordinatorsPage() {
  const all = useMachinesStore((state) => state.machines);
  const selectedId = useMachinesStore((state) => state.selectedMachineId);
  const machines = useMemo(() => all.filter(isMachineEnabled), [all]);
  const [pickedId, setPickedId] = useState<string | null>(null);
  const machine =
    machines.find((entry) => entry.id === pickedId) ??
    machines.find((entry) => entry.id === selectedId) ??
    machines[0] ??
    null;
  const [view, setView] = useState<View_ | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [outdated, setOutdated] = useState(false);
  /** Bumped when the picked computer changes: an answer from an earlier one is dropped. */
  const generation = useRef(0);
  /** Changes not yet answered; a read that lands meanwhile keeps the page as it is (as the desktop's `saving`). */
  const saving = useRef(0);
  /** Bumped when a change starts: a read that started before it is older than the change and is dropped. */
  const changes = useRef(0);
  /** The computer has no coordinator settings yet: the 15-second read stops asking it. */
  const outdatedRef = useRef(false);

  const send = useCallback(
    async (method: string, params: Record<string, unknown>) => {
      if (machine === null) return;
      const current = generation.current;
      const isRead = method === 'readCoordinatorSettings';
      const startedAfter = changes.current;
      if (!isRead) {
        saving.current += 1;
        changes.current += 1;
      }
      const answer = await call<View_>(machine, method, params).finally(() => {
        if (!isRead) saving.current -= 1;
      });
      if (current !== generation.current) return;
      if (isRead && (saving.current > 0 || startedAfter !== changes.current)) return;
      outdatedRef.current = answer.outdated;
      if (answer.result !== null) {
        setView(answer.result);
        setError(null);
        setOutdated(false);
        return;
      }
      setOutdated(answer.outdated);
      setError(answer.error);
      // A refused change: show what the computer has, keeping the error on screen.
      if (!isRead)
        void call<View_>(machine, 'readCoordinatorSettings', {}).then((read) => {
          if (current === generation.current && saving.current === 0 && read.result !== null) setView(read.result);
        });
    },
    [machine],
  );

  useEffect(() => {
    generation.current += 1;
    outdatedRef.current = false;
    setView(null);
    setError(null);
    setOutdated(false);
    void send('readCoordinatorSettings', {});
    const timer = setInterval(() => {
      if (!outdatedRef.current) void send('readCoordinatorSettings', {});
    }, 15_000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [machine?.id]);

  if (machine === null)
    return (
      <SettingsScreenLayout>
        <Caption>Connect a computer first: coordinators run on your computer.</Caption>
      </SettingsScreenLayout>
    );

  return (
    <SettingsScreenLayout>
      {machines.length > 1 ? (
        <SettingsSection name="settings:coordinators:computer">
          <PickerRow
            label="Computer"
            options={machines.map((entry) => ({ value: entry.id, label: machineDisplayLabel(entry) }))}
            value={machine.id}
            onChange={setPickedId}
          />
        </SettingsSection>
      ) : null}
      {outdated ? (
        <NoticeCard
          tone="info"
          title={`Update Ghostex on ${machineName(machine)}`}
          detail="Its coordinator settings need a newer Ghostex there. A coordinator's View playbook still works."
        />
      ) : error !== null ? (
        <NoticeCard
          title="Couldn't reach the coordinator setup"
          detail={error}
          actions={
            view === null ? [{ label: 'Try again', onPress: () => void send('readCoordinatorSettings', {}) }] : []
          }
        />
      ) : null}
      {view === null ? (
        error === null ? (
          <Caption>Reading the coordinator setup…</Caption>
        ) : null
      ) : (
        <CoordinatorsBody
          key={machine.id}
          machine={machine}
          view={view}
          set={(change) => void send('setCoordinatorSettings', change)}
          reread={() => void send('readCoordinatorSettings', {})}
          onError={setError}
        />
      )}
    </SettingsScreenLayout>
  );
}

function CoordinatorsBody({
  machine,
  view,
  set,
  reread,
  onError,
}: {
  machine: MachineRecord;
  view: View_;
  set: (change: Record<string, unknown>) => void;
  /** Reads the setup again: saving overrides changes which coordinators are behind. */
  reread: () => void;
  onError: (message: string) => void;
}) {
  const styles = useSettingsStyles();
  const appearance = useAppearance();
  const agents = view.agents ?? [];
  const low = view.setup.lowUsage ?? {};
  const choice = low.choice === 'switch' || low.choice === 'stay' ? low.choice : 'ask';
  const cap = typeof view.setup.weeklyCap === 'number' ? Math.round(view.setup.weeklyCap) : null;
  const caps = cap !== null && !WEEKLY_CAPS.includes(cap) ? [...WEEKLY_CAPS, cap].sort((a, b) => a - b) : WEEKLY_CAPS;
  const modelOptions = agents.flatMap((agent) =>
    agent.models.length === 0
      ? [{ value: `${agent.agentId}${PICK_SEPARATOR}`, label: agentName(agent.name) }]
      : agent.models.map((model) => ({
          value: `${agent.agentId}${PICK_SEPARATOR}${model.value}`,
          label: `${agentName(agent.name)} · ${model.label}`,
        })),
  );

  const [playbook, setPlaybook] = useState<PlaybookView | null>(null);
  const [viewing, setViewing] = useState(false);
  const [sectionsOpen, setSectionsOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editingSection, setEditingSection] = useState<PlaybookSection | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  /** "Use Coordinator v2" as last read or just switched; null when the computer does not answer it. */
  const [useV2, setUseV2] = useState<boolean | null>(
    typeof view.useCoordinatorV2 === 'boolean' ? view.useCoordinatorV2 : null,
  );
  useEffect(() => {
    if (typeof view.useCoordinatorV2 === 'boolean') setUseV2(view.useCoordinatorV2);
  }, [view.useCoordinatorV2]);
  /** Coordinators told to re-read, each with the change it was told about (`project:session@since`). */
  const [told, setTold] = useState<string[]>([]);

  useEffect(() => {
    let cancelled = false;
    void call<typeof playbook>(machine, 'readCoordinatorPlaybook', {}).then((answer) => {
      if (!cancelled && answer.result !== null) setPlaybook(answer.result);
    });
    return () => {
      cancelled = true;
    };
  }, [machine]);

  // A coordinator that caught up, or whose rules changed again, gets its button back.
  useEffect(() => {
    const waiting = new Set(
      view.coordinators
        .filter((entry) => (entry.rules?.state ?? 'current') !== 'current')
        .map((entry) => `${entry.projectId}:${entry.sessionId}@${entry.rules?.since ?? ''}`),
    );
    setTold((current) => {
      const kept = current.filter((key) => waiting.has(key));
      return kept.length === current.length ? current : kept;
    });
  }, [view.coordinators]);

  const saveOverrides = async (text: string) => {
    const answer = await call<PlaybookView>(machine, 'setCoordinatorPlaybook', { overrides: text });
    if (answer.result !== null) {
      setPlaybook(answer.result);
      setEditing(false);
      setEditError(null);
      reread();
    } else {
      setEditError(answer.error);
    }
  };

  const saveSectionOverride = async (sectionId: string, text: string) => {
    const trimmed = text.trim();
    const answer = await call<PlaybookView>(machine, 'setCoordinatorPlaybook', {
      sectionOverride:
        trimmed.length === 0
          ? { section: sectionId, reset: true, scope: 'allProjects' }
          : { section: sectionId, text: trimmed, scope: 'allProjects' },
    });
    if (answer.result !== null) {
      setPlaybook(answer.result);
      setEditingSection(null);
      setEditError(null);
      reread();
    } else {
      setEditError(answer.error);
    }
  };

  const tell = async (coordinator: Coordinator, key: string) => {
    const answer = await call<unknown>(machine, 'tellCoordinatorReread', {
      projectId: coordinator.projectId,
      sessionId: coordinator.sessionId,
    });
    if (answer.error === null) setTold((current) => [...current, key]);
    else onError(answer.error);
  };

  return (
    <>
      <SettingsSection name="settings:coordinators:models">
        <SectionHeader title="Thread models" />
        <Caption>
          What a coordinator starts a thread on for each kind of work. A coordinator uses another only when you ask it
          to.
        </Caption>
        {KINDS.map(({ key, kind, title }, index) => {
          const pick = view.setup.work[key];
          const efforts = effortOptions(agents, pick, index);
          return (
            <View key={kind}>
              <PickerRow
                label={title}
                options={modelOptions}
                value={pick ? `${pick.agent}${PICK_SEPARATOR}${pick.model}` : null}
                onChange={(next) => {
                  const [agent, model] = next.split(PICK_SEPARATOR);
                  set({ work: { kind, agent, ...(model ? { model } : {}) } });
                }}
              />
              {efforts.length > 0 && pick ? (
                <SegmentedRow
                  label={`${title} effort`}
                  options={efforts}
                  value={pick.effort}
                  onChange={(effort) => set({ work: { kind, effort } })}
                />
              ) : null}
            </View>
          );
        })}
      </SettingsSection>
      <SettingsSection name="settings:coordinators:low-usage">
        <SectionHeader title="When usage runs low" />
        {/* The segmented control anchors the Settings search result itself. */}
        <View style={styles.card}>
          <Text style={styles.cardLabel}>When an agent runs low</Text>
          <SegmentedRow
            label="When an agent runs low"
            options={[
              { value: 'switch', label: 'Switch agent' },
              { value: 'ask', label: 'Ask me' },
              { value: 'stay', label: 'Wait for reset' },
            ]}
            value={choice}
            onChange={(next) => set({ lowUsage: next })}
          />
          <Text style={styles.linkDescription}>
            {choice === 'switch'
              ? 'Once every account of an agent has little room left, new threads start on the agent you pick below.'
              : choice === 'stay'
                ? 'New threads stay on the same agent and wait for its usage to reset.'
                : 'The coordinator asks you once before it starts new threads on another agent.'}
          </Text>
        </View>
        {/* CDXC:Settings 2026-11-14 DECISION (AGENTS.md, Q3107): Switch to matters only while Switch agent is
            picked, so it is hidden otherwise. */}
        {choice === 'switch' ? (
          <PickerRow
            label="↳ Switch to"
            sheetTitle="Switch to"
            subtitle="Each kind of work moves to this agent's model and effort for that kind."
            options={agents.map((agent) => ({
              value: agent.agentId,
              label: `${agentName(agent.name)}, matched by kind`,
            }))}
            value={low.otherAgent ?? null}
            onChange={(next) => set({ otherAgent: next })}
          />
        ) : null}
        <PickerRow
          label="Keep every account under"
          subtitle="A new thread never starts on an account that has used this much of its weekly limit."
          options={[
            { value: 'none', label: 'No cap' },
            ...caps.map((entry) => ({ value: String(entry), label: `${entry}% of weekly` })),
          ]}
          value={cap === null ? 'none' : String(cap)}
          onChange={(next) => set({ weeklyCap: next === 'none' ? null : Number(next) })}
        />
      </SettingsSection>
      <SettingsSection name="settings:coordinators:computers">
        <SectionHeader title="Where threads run" />
        <Caption>
          Computers a coordinator may start threads on. Connected computers show here once their agents are shared.
        </Caption>
        {view.computers.map((computer) => (
          <ToggleRow
            key={computer.name}
            label={computer.name}
            detail={computer.local ? `The computer these settings are on` : undefined}
            value={computer.allowed !== false}
            onValueChange={(allowed) => set({ computer: { name: computer.name, allowed } })}
          />
        ))}
        <Caption>Accounts threads may use: set on each account in the computer&apos;s Settings &gt; Accounts.</Caption>
      </SettingsSection>
      <SettingsSection name="settings:coordinators:playbook">
        <SectionHeader title="Playbook" />
        {useV2 !== null ? (
          <ToggleRow
            label="Use Coordinator v2"
            detail="New coordinators start on Coordinator v2: work items, an Inbox for what needs you, and Live pages for status. Off, they start on v1. Coordinators you already have keep their version; while this is on, a v1 coordinator offers Upgrade to v2."
            value={useV2}
            onValueChange={(next) => {
              setUseV2(next);
              void saveUseCoordinatorV2(machine, next).then((failed) => {
                if (failed !== null) {
                  setUseV2(!next);
                  onError(failed);
                } else reread();
              });
            }}
          />
        ) : null}
        <LinkRow
          title="View playbook"
          description="How your coordinators work: Ghostex's playbook (with your section overrides), then any extra rules."
          onPress={() => setViewing(true)}
        />
        {(playbook?.sections?.length ?? 0) > 0 ? (
          <>
            <LinkRow
              title="Playbook sections"
              description={(() => {
                const list = playbook?.sections ?? [];
                const count = list.filter((entry) => entry.overridden).length;
                if (count === 0) return `${list.length} sections · Tap to override one in place`;
                const word = count === 1 ? '1 overridden' : `${count} overridden`;
                return `${word} of ${list.length} · Untouched sections keep updates`;
              })()}
              onPress={() => setSectionsOpen((open) => !open)}
            />
            {sectionsOpen
              ? (playbook?.sections ?? []).map((section) => (
                  <LinkRow
                    key={section.id}
                    title={`## ${section.heading}`}
                    description={sectionStatusLine(section)}
                    onPress={() => {
                      setEditError(null);
                      setEditingSection(section);
                    }}
                  />
                ))
              : null}
          </>
        ) : null}
        <LinkRow
          title={(playbook?.sections?.length ?? 0) > 0 ? 'Extra rules' : 'Edit overrides'}
          description={overridesLine(playbook)}
          onPress={() => {
            setEditError(null);
            setEditing(true);
          }}
        />
      </SettingsSection>
      <SettingsSection name="settings:coordinators:yours">
        <SectionHeader title="Your coordinators" />
        {view.coordinators.length === 0 ? (
          <Caption>No coordinators yet. Start one from a project&apos;s New menu.</Caption>
        ) : (
          view.coordinators.map((coordinator) => {
            const key = `${coordinator.projectId}:${coordinator.sessionId}@${coordinator.rules?.since ?? ''}`;
            const behind = (coordinator.rules?.state ?? 'current') !== 'current';
            const isTold = told.includes(key);
            return (
              <View key={key} style={styles.row}>
                <View style={styles.rowText}>
                  <Text style={styles.cardLabel} numberOfLines={1}>
                    {coordinator.title || 'Coordinator'}
                    <Text style={styles.linkDescription}>{`  ${coordinator.project}`}</Text>
                  </Text>
                  <Text style={styles.linkDescription}>{rulesLine(coordinator)}</Text>
                </View>
                {behind ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={isTold ? 'Told' : `Tell ${coordinator.title || 'the coordinator'} to re-read`}
                    disabled={isTold}
                    style={({ pressed }) => [
                      rowStyles.button,
                      { backgroundColor: pressed ? appearance.neutralFillPressed : appearance.neutralFill },
                    ]}
                    onPress={() => void tell(coordinator, key)}
                  >
                    <Text style={styles.cardLabel}>{isTold ? 'Told' : 'Tell it to re-read'}</Text>
                  </Pressable>
                ) : null}
              </View>
            );
          })
        )}
      </SettingsSection>
      {viewing ? (
        <CoordinatorPlaybookSheet
          computer={machineName(machine)}
          load={async () => {
            const answer = await call<{ guide?: string }>(machine, 'readCoordinatorGuide', {});
            if (answer.result === null) throw new Error(answer.error ?? 'The playbook did not load.');
            return (answer.result.guide ?? '').trim();
          }}
          onClose={() => setViewing(false)}
        />
      ) : null}
      <PromptDialog
        visible={editing}
        title={(playbook?.sections?.length ?? 0) > 0 ? 'Extra playbook rules' : 'Playbook overrides'}
        body="Appended after Ghostex's playbook for every coordinator. Leave empty to remove."
        placeholder="Write extra rules"
        initialValue={playbook?.overrides?.text ?? ''}
        multiline
        error={editError}
        confirmLabel="Save"
        onSubmit={(text) => void saveOverrides(text)}
        onCancel={() => {
          setEditing(false);
          setEditError(null);
        }}
      />
      {editingSection !== null ? (
        <PromptDialog
          key={editingSection.id}
          visible
          title={editingSection.heading}
          body="Replaces only this section for all projects; other sections keep Ghostex's updates. Clear all text to restore Ghostex's default."
          placeholder="Replacement text for this section"
          initialValue={editingSection.text}
          multiline
          error={editError}
          confirmLabel="Save"
          onSubmit={(text) => void saveSectionOverride(editingSection.id, text)}
          onCancel={() => {
            setEditingSection(null);
            setEditError(null);
          }}
        />
      ) : null}
    </>
  );
}

const rowStyles = StyleSheet.create({
  button: { minHeight: 36, justifyContent: 'center', paddingHorizontal: 14, borderRadius: GhostexRadii.row },
});
