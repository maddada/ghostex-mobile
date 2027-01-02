/**
 * Settings › Apps: the apps outside Ghostex that may use the computer picked at the top, what each one may do, the
 * switch that closes the address for all of them, and Connect an app. The desktop's Settings > Devices > Apps
 * (apps/desktop/src/app/window/settings_modal/tabs/remote/outside_apps.rs in the Ghostex repo) shows the same.
 *
 * CDXC:OutsideApps 2026-12-30 WHY: a page of its own among the computer's pages, not a part of the phone's Devices
 * page: that one is about how this phone reaches the computers, and this list is another one per computer.
 */

import { useFocusEffect } from '@react-navigation/native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, BackHandler, View } from 'react-native';

import { MASK_HOST } from '../../broadcast/mask';
import { useConfirmInPlace } from '../../components/common/confirmInPlace';
import { DialogButton, DialogButtons } from '../../components/common/dialog/DialogParts';
import {
  alsoOn,
  confirmReason,
  fromComputer,
  mayInRow,
  OutsideAppsCopy,
  overComputer,
  projectCount,
  signedOut,
  usedAgo,
} from '../../copy/outsideApps';
import {
  changeOutsideApps,
  noteOutsideAppsReading,
  readOutsideApps,
  useOtherComputers,
  useOutsideAppsComputer,
  type OutsideAppsReading,
} from '../../settings/outsideApps';
import type { MachineRecord } from '../../machines/store';
import {
  elsewhereParams,
  type OtherComputer,
  type OutsideApp,
  type OutsideAppsState,
  type Visitor,
} from '../../settings/outsideAppsState';
import { useBroadcastMode } from '../../settingsSync/broadcastMode';
import { ConnectAppView } from './outsideApps/ConnectAppView';
import { AppLogo, BackRow, grantedProjects, GrantFields, mayBeGranted, type Grant } from './outsideApps/parts';
import { SettingsSection } from './SectionBoundary';
import {
  Caption,
  LinkRow,
  NoticeCard,
  SectionHeader,
  SettingsGroup,
  SettingsScreenLayout,
  ToggleRow,
  ValueRow,
} from './SettingsControls';

type View_ = { kind: 'home' } | { kind: 'app'; id: string } | { kind: 'connect' };
type Change = (params: Record<string, unknown> & { op: string }) => Promise<boolean>;

/** What it may do, where, and when it was last there, in one line. */
function appLine(app: OutsideApp, now: number): string {
  const parts = [mayInRow(app.level)];
  parts.push(app.projects === 'all' ? OutsideAppsCopy.projectsAll : projectCount(app.projects.length));
  // In front: a line that is too long loses its end.
  parts.push(...app.computers.map((there) => alsoOn(there.name)));
  if (!app.signedIn) parts.unshift(signedOut());
  else if (app.lastUsedAtMs !== null) parts.push(usedAgo(now, app.lastUsedAtMs));
  return parts.join(' · ');
}

/** Over which computer it comes, what it may do, and when it was last here. */
function visitorLine(visitor: Visitor, now: number): string {
  const parts = [overComputer(visitor.computer), mayInRow(visitor.level)];
  if (visitor.lastUsedAtMs !== null) parts.push(usedAgo(now, visitor.lastUsedAtMs));
  return parts.join(' · ');
}

export default function OutsideAppsPage() {
  const { machine } = useOutsideAppsComputer();
  const [reading, setReading] = useState<OutsideAppsReading | null>(null);
  const [view, setView] = useState<View_>({ kind: 'home' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The computer shown now, so an answer of the one picked before lands nowhere.
  const shown = useRef<string | null>(null);
  shown.current = machine?.id ?? null;
  /** Counts the changes, so an older read never undoes one. */
  const changes = useRef(0);

  const read = useCallback(async () => {
    if (machine === null) return;
    const before = changes.current;
    const next = await readOutsideApps(machine);
    noteOutsideAppsReading(machine.id, next);
    if (shown.current !== machine.id || changes.current !== before) return;
    // One that fails leaves what is known on the page.
    setReading((known) => (next.kind === 'failed' && known?.kind === 'values' ? known : next));
  }, [machine]);

  useEffect(() => {
    setReading(null);
    setError(null);
    setView({ kind: 'home' });
  }, [machine?.id]);

  useFocusEffect(
    useCallback(() => {
      void read();
      const subscription = AppState.addEventListener('change', (next) => {
        if (next === 'active') void read();
      });
      return () => subscription.remove();
    }, [read]),
  );

  // Android's back closes an app or Connect an app before it leaves the page.
  useFocusEffect(
    useCallback(() => {
      if (view.kind === 'home') return undefined;
      const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
        setView({ kind: 'home' });
        return true;
      });
      return () => subscription.remove();
    }, [view.kind]),
  );

  const change = useCallback<Change>(
    async (params) => {
      if (machine === null || busy) return false;
      setBusy(true);
      setError(null);
      changes.current += 1;
      const answer = await changeOutsideApps(machine, params, confirmReason());
      if (shown.current !== machine.id) {
        setBusy(false);
        return false;
      }
      setBusy(false);
      if (!answer.ok) {
        setError(fromComputer(answer.refusal.message));
        void read();
        return false;
      }
      // Taken away now, but back after a restart: that has to be read.
      setError(answer.value.notSaved === null ? null : fromComputer(answer.value.notSaved));
      setReading((known) => ({
        kind: 'values',
        state: {
          ...answer.value,
          projects: answer.value.projects ?? (known?.kind === 'values' ? known.state.projects : null),
        },
      }));
      return true;
    },
    [machine, busy, read],
  );

  if (machine === null) {
    return (
      <SettingsScreenLayout>
        <NoticeCard
          icon="device-desktop"
          title={OutsideAppsCopy.noComputer}
          detail={OutsideAppsCopy.noComputerDetail}
        />
      </SettingsScreenLayout>
    );
  }

  const state = reading?.kind === 'values' ? reading.state : null;
  const home = () => {
    setView({ kind: 'home' });
    setError(null);
    void read();
  };
  const app = view.kind === 'app' ? (state?.apps.find((entry) => entry.id === view.id) ?? null) : null;
  const failed = error === null ? null : <NoticeCard tone="error" title={OutsideAppsCopy.failed} detail={error} />;

  return (
    <SettingsScreenLayout>
      {view.kind === 'connect' && state !== null ? (
        <ConnectAppView
          key={machine.id}
          machine={machine}
          state={state}
          onState={(next) => {
            changes.current += 1;
            setReading({ kind: 'values', state: next });
          }}
          onClose={home}
        />
      ) : app !== null && state !== null ? (
        <AppView
          key={app.id}
          machine={machine}
          app={app}
          state={state}
          busy={busy}
          failed={failed}
          onChange={change}
          onBack={home}
        />
      ) : (
        <Home
          state={state}
          failedRead={reading?.kind === 'failed' ? fromComputer(reading.message) : null}
          busy={busy}
          failed={failed}
          onRead={() => void read()}
          onChange={change}
          onView={(next) => {
            setError(null);
            setView(next);
          }}
        />
      )}
    </SettingsScreenLayout>
  );
}

function Home({
  state,
  failedRead,
  busy,
  failed,
  onRead,
  onChange,
  onView,
}: {
  state: OutsideAppsState | null;
  failedRead: string | null;
  busy: boolean;
  failed: React.ReactNode;
  onRead: () => void;
  onChange: Change;
  onView: (view: View_) => void;
}) {
  const broadcast = useBroadcastMode();
  const confirm = useConfirmInPlace();
  if (failedRead !== null) {
    return (
      <NoticeCard
        tone="error"
        title={OutsideAppsCopy.readFailed}
        detail={failedRead}
        action={{ label: OutsideAppsCopy.tryAgain, onPress: onRead }}
      />
    );
  }
  const none = state !== null && state.apps.length === 0 && state.fromNewer.length === 0;
  const address =
    state === null
      ? '…'
      : state.opening
        ? OutsideAppsCopy.addressOpening
        : !state.on
          ? none
            ? OutsideAppsCopy.addressNone
            : OutsideAppsCopy.addressClosed
          : state.own
            ? broadcast
              ? MASK_HOST
              : state.ownAddress
            : OutsideAppsCopy.addressTunnel;
  const now = Date.now();
  return (
    <>
      <SettingsSection name="settings:outsideApps:way">
        <SettingsGroup>
          <ToggleRow
            label={OutsideAppsCopy.letIn}
            help={OutsideAppsCopy.letInHelp}
            value={state?.on === true}
            onValueChange={(on) => {
              // Without an app there is nobody to let in.
              if (state === null || busy || (on && none)) return;
              void onChange({ op: on ? 'switchOn' : 'off' });
            }}
          />
          <ValueRow label={OutsideAppsCopy.address} value={address} />
        </SettingsGroup>
        {state?.on === true && state.addressLost ? (
          <NoticeCard
            tone="error"
            title={OutsideAppsCopy.addressGone}
            detail={OutsideAppsCopy.addressGoneDetail}
            action={{
              label: OutsideAppsCopy.newAddress,
              busy,
              disabled: busy,
              onPress: () => void onChange({ op: 'newAddress' }),
            }}
          />
        ) : state?.on === true && state.problem !== null ? (
          <NoticeCard title={OutsideAppsCopy.addressProblem} detail={fromComputer(state.problem)} />
        ) : null}
        {failed}
      </SettingsSection>
      <SettingsSection name="settings:outsideApps:apps">
        <SectionHeader title={OutsideAppsCopy.yourApps} />
        {state === null || none ? (
          <Caption>{state === null ? OutsideAppsCopy.loading : OutsideAppsCopy.none}</Caption>
        ) : (
          <SettingsGroup>
            {state.apps.map((app) => (
              <LinkRow
                key={app.id}
                title={app.name}
                verbatim
                icon={<AppLogo kind={app.kind} />}
                description={appLine(app, now)}
                onPress={() => onView({ kind: 'app', id: app.id })}
              />
            ))}
            {state.fromNewer.map((app) => (
              <LinkRow
                key={app.id}
                title={app.name}
                verbatim
                icon={<AppLogo kind={null} />}
                description={OutsideAppsCopy.newer}
                value={confirm.label(app.id, OutsideAppsCopy.remove)}
                onPress={() => confirm.press(app.id, () => void onChange({ op: 'remove', appId: app.id }))}
              />
            ))}
          </SettingsGroup>
        )}
        <SettingsGroup>
          <LinkRow
            title={OutsideAppsCopy.connect}
            onPress={() => {
              if (state !== null && !busy) onView({ kind: 'connect' });
            }}
          />
        </SettingsGroup>
      </SettingsSection>
      {state === null || state.visitors.length === 0 ? null : (
        <SettingsSection name="settings:outsideApps:visitors">
          <SectionHeader title={OutsideAppsCopy.visitors} />
          <SettingsGroup>
            {state.visitors.map((visitor) => (
              <ToggleRow
                key={`${visitor.computerId}/${visitor.appId}`}
                label={visitor.name}
                verbatim
                help={visitorLine(visitor, now)}
                value={!visitor.stopped}
                onValueChange={(on) => {
                  if (busy) return;
                  const { computerId, appId } = visitor;
                  void onChange({ op: on ? 'letVisitor' : 'stopVisitor', computerId, appId });
                }}
              />
            ))}
          </SettingsGroup>
        </SettingsSection>
      )}
    </>
  );
}

/** One app: whether it may come in, what it may do and where, and Remove. */
function AppView({
  machine,
  app,
  state,
  busy,
  failed,
  onChange,
  onBack,
}: {
  machine: MachineRecord;
  app: OutsideApp;
  state: OutsideAppsState;
  busy: boolean;
  failed: React.ReactNode;
  onChange: Change;
  onBack: () => void;
}) {
  const confirm = useConfirmInPlace();
  const has: Grant = {
    level: app.level,
    all: app.projects === 'all',
    projects: app.projects === 'all' ? [] : app.projects,
    elsewhere: app.elsewhere,
  };
  const connected = useOtherComputers(machine);
  // One that isn't connected now keeps what was picked on it, and can only be taken away.
  const away: OtherComputer[] = app.computers
    .filter((had) => !connected.some((entry) => entry.id === had.id))
    .map((had) => ({ ...had, projects: [], why: OutsideAppsCopy.notConnected }));
  // What is being changed; null while it is what the app has.
  const [draft, setDraft] = useState<Grant | null>(null);
  const grant = draft ?? has;
  return (
    <>
      <BackRow label={OutsideAppsCopy.back} onPress={onBack} />
      <SettingsSection name="settings:outsideApps:app">
        <SectionHeader title={app.name} verbatim />
        <Caption>{appLine(app, Date.now())}</Caption>
        <SettingsGroup>
          <ToggleRow
            label={OutsideAppsCopy.letAppIn}
            value={app.enabled}
            onValueChange={(enabled) => {
              if (!busy) void onChange({ op: 'setApp', appId: app.id, enabled });
            }}
          />
        </SettingsGroup>
      </SettingsSection>
      <GrantFields
        grant={grant}
        offered={state.projects ?? []}
        computers={[...connected, ...away]}
        locked={busy}
        onChange={setDraft}
      />
      {failed}
      <View style={{ gap: 8 }}>
        <DialogButtons>
          {draft !== null ? (
            <DialogButton
              label={OutsideAppsCopy.save}
              kind="primary"
              busy={busy}
              disabled={!mayBeGranted(draft)}
              onPress={() => {
                void onChange({
                  op: 'setApp',
                  appId: app.id,
                  level: draft.level,
                  projects: grantedProjects(draft),
                  computers: elsewhereParams(draft.elsewhere),
                }).then((saved) => {
                  if (saved) setDraft(null);
                });
              }}
            />
          ) : null}
          <DialogButton
            label={confirm.label('remove', OutsideAppsCopy.remove)}
            kind="destructive"
            disabled={busy}
            onPress={() =>
              confirm.press('remove', () => {
                void onChange({ op: 'remove', appId: app.id }).then((removed) => {
                  if (removed) onBack();
                });
              })
            }
          />
        </DialogButtons>
        <Caption>{OutsideAppsCopy.removeHelp}</Caption>
      </View>
    </>
  );
}
