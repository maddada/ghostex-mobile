/**
 * Settings › Coordinators: the computer's Settings › Coordinators for one computer (the setup is each computer's own:
 * its gxserver keeps it and every coordinator there starts threads from it). Read and saved through that computer's
 * `/api/readCoordinatorSettings` and `/api/setCoordinatorSettings` (server/src/coordinators/settings.rs), and its Thread models picker through `/api/coordinatorWorkMenu`
 * (CoordinatorWorkPickRows.tsx). A computer whose Ghostex predates the page
 * answers none of them, so the page shows one card asking to update it; a coordinator's View playbook sheet keeps
 * working there.
 *
 * CDXC:Coordinators 2026-12-05 DECISION: User: "YES to a phone Coordinators screen": the same sections and behaviour
 * as the computer's Settings › Coordinators (Q401 to Q405), leaving out what a phone cannot do (opening a page on the
 * computer, the board's layout, which is a desktop button). Since 2026-12-08 (user: "remove this section please") there
 * is no Your coordinators list with Tell it to re-read, matching the computer.
 *
 * CDXC:Coordinators 2026-12-24 DECISION: User (phone Settings page 2), of "goes against your choice of 5 December, 'YES to a phone Coordinators screen' ... The screen stays, only this part leaves": Customize coordinator (its mode, the playbook's sections, extra and worker rules, reply length, reminders and blocking the agents' own helpers) is changed on the computer only (search/computerOnlySettings.ts); what is set there keeps working.
 * SEE-ALSO: apps/desktop/src/app/window/settings_modal/tabs/coordinators.rs (the desktop page, its effort window and
 * its words).
 */

import { useCallback, useEffect, useRef, useState } from 'react';

import { chatMachineLink, unreachableMessage } from '../../chat/rust/machine-link';
import { machineName, type MachineRecord } from '../../machines/store';
import { useSettingsComputer } from '../../settings/settingsComputer';
import { CoordinatorCopyFromMain } from './CoordinatorCopyFromMain';
import { CoordinatorWorkPickRows, type NoRoom, type WorkPickLabels } from './CoordinatorWorkPickRows';
import { SettingsSection } from './SectionBoundary';
import {
  Caption,
  NoticeCard,
  PickerRow,
  SectionHeader,
  SegmentedRow,
  SettingsGroup,
  SettingsScreenLayout,
  ToggleRow,
} from './SettingsControls';

const CALL_TIMEOUT_MS = 15_000;
/** The kinds of work: the setup's key, what the page sends, the row's title. */
const KINDS = [
  { key: 'large', kind: 'large', title: 'Large and complex work' },
  { key: 'hard', kind: 'focused', title: 'Hard, focused work' },
  { key: 'simple', kind: 'simple', title: 'Simple work' },
] as const;

type Agent = {
  agentId: string;
  name: string;
  /** Its logo name, for the Thread models rows. */
  icon?: string;
  models: { value: string; label: string; efforts?: { value: string; label: string }[] }[];
};
type View_ = {
  /** Only a read on a computer that knows about usage includes this. */
  noRoom?: NoRoom[];
  setup: {
    work: Partial<Record<'large' | 'hard' | 'simple', WorkPickLabels>>;
    /** The models after the first one; a computer from before 2027-01-01 answers none. */
    then?: Partial<Record<'large' | 'hard' | 'simple', WorkPickLabels[]>>;
    /** Whether a thread whose model runs out goes on with the next one by itself. */
    carryOn?: boolean;
    lowUsage?: { choice?: string; otherAgent?: string };
  };
  agents: Agent[];
  computers: { name: string; local?: boolean; allowed?: boolean }[];
  /** "Continue worker threads after Ghostex closes"; a computer from before 2026-12-16 answers none. */
  continueWorkersAfterRestart?: boolean;
  /** "Close finished workers"; a computer from before 2026-12-24 answers none. */
  closeFinishedWorkers?: boolean;
};
type Answer<T> = { result: T | null; error: string | null; outdated: boolean };

/** "Claude" for "Claude CLI". */
function agentName(name: string): string {
  return name.endsWith(' CLI') ? name.slice(0, -4) : name;
}

async function call<T>(machine: MachineRecord, method: string, params: Record<string, unknown>): Promise<Answer<T>> {
  try {
    const request = method === 'readCoordinatorSettings' ? { ...params, room: true } : params;
    const answer = await chatMachineLink(machine).rpc(method, request, CALL_TIMEOUT_MS);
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

/** Saves one of the switches that are keys of that computer's settings file. */
async function saveCoordinatorSwitch(machine: MachineRecord, key: string, on: boolean): Promise<string | null> {
  try {
    const answer = await chatMachineLink(machine).rpc(
      'dispatchRendererCommand',
      {
        action: 'updateSettingsPatch',
        payload: { patch: { [key]: on }, source: `mobile:${key}` },
      },
      CALL_TIMEOUT_MS,
    );
    return answer.error === null ? null : answer.error.message;
  } catch (error) {
    return error instanceof Error ? error.message : unreachableMessage(machineName(machine));
  }
}

export default function CoordinatorsPage() {
  const { machine, machines } = useSettingsComputer();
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

  // Saves and picker answers omit usage. Keep it for matching models until the next read.
  const saved = useCallback((page: View_) => {
    setView((previous) => ({ ...page, noRoom: page.noRoom ?? previous?.noRoom }));
  }, []);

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
        if (isRead) setView(answer.result);
        else saved(answer.result);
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
    [machine, saved],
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
        <CoordinatorCopyFromMain
          key={machine.id}
          machine={machine}
          machines={machines}
          onChanged={() => void send('readCoordinatorSettings', {})}
        />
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
          onView={(page) => {
            changes.current += 1;
            saved(page as View_);
            void send('readCoordinatorSettings', {});
            setError(null);
          }}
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
  onView,
  onError,
}: {
  machine: MachineRecord;
  view: View_;
  set: (change: Record<string, unknown>) => void;
  /** Reads the setup again after a switch that is kept beside it was saved. */
  reread: () => void;
  /** A Thread models pick's answer: the page's new state. */
  onView: (page: unknown) => void;
  onError: (message: string) => void;
}) {
  const agents = view.agents ?? [];
  const low = view.setup.lowUsage ?? {};
  const then = view.setup.then;
  const models = KINDS.map(({ key }) => {
    const first = view.setup.work[key];
    return first === undefined ? [] : [first, ...(then?.[key] ?? [])];
  });
  const several = models.some((list) => list.length > 1);
  const choice = low.choice === 'switch' || low.choice === 'stay' ? low.choice : 'ask';

  /** "Continue worker threads after Ghostex closes" as last read or just switched; null when the computer does not answer it. */
  const [continueWorkers, setContinueWorkers] = useState<boolean | null>(
    typeof view.continueWorkersAfterRestart === 'boolean' ? view.continueWorkersAfterRestart : null,
  );
  useEffect(() => {
    if (typeof view.continueWorkersAfterRestart === 'boolean') setContinueWorkers(view.continueWorkersAfterRestart);
  }, [view.continueWorkersAfterRestart]);
  /** "Close finished workers", the same way. */
  const [closeFinished, setCloseFinished] = useState<boolean | null>(
    typeof view.closeFinishedWorkers === 'boolean' ? view.closeFinishedWorkers : null,
  );
  useEffect(() => {
    if (typeof view.closeFinishedWorkers === 'boolean') setCloseFinished(view.closeFinishedWorkers);
  }, [view.closeFinishedWorkers]);

  return (
    <>
      <SettingsSection name="settings:coordinators:models">
        <SectionHeader
          title="Thread models"
          help={
            several
              ? 'The agent, model and effort a coordinator starts a thread on, for each kind of work. The first model with room gets it. It uses another only when you ask it to.'
              : 'The agent, model and effort a coordinator starts a thread on, for each kind of work. It uses another only when you ask it to.'
          }
        />
        <SettingsGroup>
          <CoordinatorWorkPickRows
            machine={machine}
            kinds={KINDS}
            picks={models}
            lists={then != null}
            noRoom={view.noRoom}
            set={set}
            icons={Object.fromEntries(agents.map((agent) => [agent.agentId, agent.icon ?? '']))}
            onView={onView}
            onError={onError}
          />
        </SettingsGroup>
      </SettingsSection>
      <SettingsSection name="settings:coordinators:low-usage">
        <SectionHeader title="When usage runs low" />
        <SettingsGroup>
          {several ? (
            <ToggleRow
              label="Go on with the next model"
              help="When a thread's model runs out while it works, the thread goes on with the next model in its list. Off, it waits and you pick on its card."
              value={view.setup.carryOn !== false}
              onValueChange={(on) => set({ carryOn: on })}
            />
          ) : null}
          <SegmentedRow
            label="When an agent runs low"
            help={[
              'Switch agent: once every account of an agent has little room left, new threads start on the agent you pick below.',
              'Ask me: the coordinator asks you once before it does that. Wait for reset: new threads wait for the same agent.',
            ]}
            options={[
              { value: 'switch', label: 'Switch agent' },
              { value: 'ask', label: 'Ask me' },
              { value: 'stay', label: 'Wait for reset' },
            ]}
            value={choice}
            onChange={(next) => set({ lowUsage: next })}
          />
          {/* CDXC:Settings 2026-11-14 DECISION (AGENTS.md, Q3107): Switch to matters only while Switch agent is
            picked, so it is hidden otherwise. */}
          {choice === 'switch' ? (
            <PickerRow
              label="Switch to"
              dependent
              help="Each kind of work moves to this agent's model and effort for that kind."
              options={agents.map((agent) => ({
                value: agent.agentId,
                label: `${agentName(agent.name)}, matched by kind`,
              }))}
              value={low.otherAgent ?? null}
              onChange={(next) => set({ otherAgent: next })}
            />
          ) : null}
        </SettingsGroup>
      </SettingsSection>
      <SettingsSection name="settings:coordinators:computers">
        <SectionHeader
          title="Where threads run"
          help={[
            'The computers a coordinator may start threads on. A connected computer shows here once its agents are shared.',
            "Which accounts threads may use is set on each account in the computer's Settings › Accounts.",
          ]}
        />
        <SettingsGroup>
          {view.computers.map((computer) => (
            <ToggleRow
              key={computer.name}
              label={computer.name}
              detail={computer.local ? 'The computer these settings are on' : undefined}
              value={computer.allowed !== false}
              onValueChange={(allowed) => set({ computer: { name: computer.name, allowed } })}
            />
          ))}
        </SettingsGroup>
      </SettingsSection>
      {continueWorkers !== null || closeFinished !== null ? (
        <SettingsSection name="settings:coordinators:threads">
          <SettingsGroup>
            {continueWorkers !== null ? (
              <ToggleRow
                label="Continue worker threads after Ghostex closes"
                help="Worker threads that were working when Ghostex or the computer closed continue by themselves when it starts again, compacting long ones first. Off, their coordinator asks you first with Continue and Not now."
                value={continueWorkers}
                onValueChange={(next) => {
                  setContinueWorkers(next);
                  void saveCoordinatorSwitch(machine, 'coordinatorContinueWorkersAfterRestart', next).then((failed) => {
                    if (failed !== null) {
                      setContinueWorkers(!next);
                      onError(failed);
                    } else reread();
                  });
                }}
              />
            ) : null}
            {closeFinished !== null ? (
              <ToggleRow
                label="Close finished workers"
                help={[
                  "A worker's chat closes by itself two hours after it finishes. Anything it still needs from you goes to your Inbox first.",
                  'Pinned chats and chats with unmerged work stay open, and a closed chat opens again with its history.',
                ]}
                value={closeFinished}
                onValueChange={(next) => {
                  setCloseFinished(next);
                  void saveCoordinatorSwitch(machine, 'closeFinishedWorkers', next).then((failed) => {
                    if (failed !== null) {
                      setCloseFinished(!next);
                      onError(failed);
                    } else reread();
                  });
                }}
              />
            ) : null}
          </SettingsGroup>
        </SettingsSection>
      ) : null}
    </>
  );
}
