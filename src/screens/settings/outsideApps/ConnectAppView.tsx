/**
 * Connect an app, on the phone: pick the app, hand it the computer's address, type the code its sign-in page shows,
 * then Approve. The desktop's window (apps/desktop/src/app/window/connect_app_modal.rs in the Ghostex repo) has the
 * same steps, words and order.
 *
 * CDXC:OutsideApps 2026-12-30 WHY: the app's sign-in page is often on this same phone, so the view waits through a
 * visit to the browser (no over-the-air reload meanwhile). Leaving the view ends the sign-in on the computer, and
 * Approve sends what is picked first and the yes second, so a yes never says more than the screen showed.
 */

import * as Clipboard from 'expo-clipboard';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Text, TextInput, View } from 'react-native';

import { MASK_HOST } from '../../../broadcast/mask';
import { DialogButton, DialogButtons } from '../../../components/common/dialog/DialogParts';
import { SETUP_MONOSPACE } from '../../../components/onboarding/SetupPrimitives';
import {
  confirmReason,
  connectNamed,
  copyAddressAndOpen,
  copyMessageAndOpen,
  fromComputer,
  isConnected,
  letItUse,
  openNamed,
  OutsideAppsCopy,
  proxyHas,
  signsInFrom,
  theseCanAgain,
  unusualHost,
  whatToAsk,
} from '../../../copy/outsideApps';
import type { MachineRecord } from '../../../machines/store';
import { callOutsideApps, changeOutsideApps, useOtherComputers, type Refusal } from '../../../settings/outsideApps';
import {
  CODE_LENGTH,
  codeOf,
  elsewhereParams,
  newApp,
  parseAskingApp,
  type AskingApp,
  type OutsideApp,
  type OutsideAppsState,
} from '../../../settings/outsideAppsState';
import { useBroadcastMode } from '../../../settingsSync/broadcastMode';
import { useAppearance } from '../../../theme/useAppearance';
import { useHoldAutoReload } from '../../../updates/reloadRestore';
import { SettingsSection } from '../SectionBoundary';
import { Caption, LinkRow, NoticeCard, SectionHeader, SettingsGroup, useSettingsStyles } from '../SettingsControls';
import { AppLogo, BackRow, grantedProjects, GrantFields, LEAST, mayBeGranted, type Grant } from './parts';

/** How long an approved app has to come for its sign-in before the page says so. */
const FINISH_TRIES = 60;
const FINISH_EVERY_MS = 1_000;
const COPIED_FOR_MS = 1_600;

type Stage = 'pick' | 'opening' | 'hand' | 'ask' | 'finishing' | 'done';
/** A refusal the user can answer with one more button. */
type Offer = 'moveApps' | 'newAddress' | 'startAgain';

function offerFor(code: string): Offer | null {
  if (code === 'movesApps') return 'moveApps';
  if (code === 'addressLost') return 'newAddress';
  return code === 'windowClosed' ? 'startAgain' : null;
}

function Waiting({ text }: { text: string }) {
  const styles = useSettingsStyles();
  const appearance = useAppearance();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 }}>
      <ActivityIndicator size="small" color={appearance.foreground} />
      <Text style={styles.cardLabel}>{text}</Text>
    </View>
  );
}

export function ConnectAppView({
  machine,
  state: opened,
  onState,
  onClose,
}: {
  machine: MachineRecord;
  state: OutsideAppsState;
  /** The computer's newest answer, for the list behind this view. */
  onState: (state: OutsideAppsState) => void;
  onClose: () => void;
}) {
  const styles = useSettingsStyles();
  const appearance = useAppearance();
  const broadcast = useBroadcastMode();
  const [stage, setStage] = useState<Stage>('pick');
  const [state, setState] = useState(opened);
  const [kind, setKind] = useState('');
  const [code, setCode] = useState('');
  const [asked, setAsked] = useState<AskingApp | null>(null);
  const [grant, setGrant] = useState<Grant>(LEAST);
  const computers = useOtherComputers(machine);
  const [connected, setConnected] = useState<OutsideApp | null>(null);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [offer, setOffer] = useState<Offer | null>(null);
  const [copied, setCopied] = useState(false);
  const [byHand, setByHand] = useState(false);
  const [ownOpen, setOwnOpen] = useState(false);
  const [ownAddress, setOwnAddress] = useState('');
  const windowId = useRef<string | null>(null);
  /** Counts what was opened, so an answer to an older one changes nothing here. */
  const turn = useRef(0);
  useHoldAutoReload(stage !== 'pick' && stage !== 'done', 'connect-an-app');

  // A computer's record is a new one each time it answers, also while the user is at the app's page: what ends the
  // sign-in depends on which computer it is.
  const computer = useRef(machine);
  computer.current = machine;
  const endWindow = useCallback(() => {
    const id = windowId.current;
    windowId.current = null;
    if (id !== null) void callOutsideApps(computer.current, { op: 'closeWindow', windowId: id });
  }, []);

  // Left, or another computer picked: the sign-in ends on the computer too.
  useEffect(
    () => () => {
      turn.current += 1;
      endWindow();
    },
    [machine.id, endWindow],
  );

  useEffect(() => {
    if (!copied) return undefined;
    const timer = setTimeout(() => setCopied(false), COPIED_FOR_MS);
    return () => clearTimeout(timer);
  }, [copied]);

  const refused = (refusal: Refusal): void => {
    setError(fromComputer(refusal.message));
    setOffer(offerFor(refusal.code));
  };

  const pickParams = (picked: string, what: Grant) => ({
    op: 'pick',
    windowId: windowId.current,
    kind: picked,
    level: what.level,
    projects: grantedProjects(what),
    computers: elsewhereParams(what.elsewhere),
  });

  /** Opens the way (`params`: which one) and the ten minutes for one sign-in; the ones before end. */
  const open = async (picked: string, what: Grant, params: Record<string, unknown>): Promise<void> => {
    if (busy) return;
    const mine = ++turn.current;
    endWindow();
    setBusy(true);
    setChecking(false);
    setError(null);
    setOffer(null);
    setCode('');
    setAsked(null);
    setStage('opening');
    const answer = await changeOutsideApps(machine, { ...params, op: 'openWindow' }, confirmReason());
    if (turn.current !== mine) {
      // Closed before the computer said which sign-in it opened: nobody else would end that one.
      const id = answer.ok ? answer.value.windowId : null;
      if (id !== null) void callOutsideApps(machine, { op: 'closeWindow', windowId: id });
      return;
    }
    setBusy(false);
    if (!answer.ok) {
      refused(answer.refusal);
      setOffer(offerFor(answer.refusal.code) ?? 'startAgain');
      return;
    }
    windowId.current = answer.value.windowId;
    setState(answer.value);
    onState(answer.value);
    setOwnOpen(false);
    setStage('hand');
    // The computer knows what is picked before the code comes.
    const told = await callOutsideApps(machine, pickParams(picked, what));
    if (turn.current === mine && !told.ok) refused(told.refusal);
  };

  const pick = (id: string): void => {
    setKind(id);
    void open(id, grant, {});
  };

  const typed = (value: string): void => {
    if (checking) return;
    const next = codeOf(value);
    if (next === code) return;
    setCode(next);
    setError(null);
    if (next.length === CODE_LENGTH) void look(next);
  };

  const look = async (whole: string): Promise<void> => {
    const mine = turn.current;
    setChecking(true);
    const answer = await callOutsideApps(machine, { op: 'look', windowId: windowId.current, code: whole });
    if (turn.current !== mine) return;
    setChecking(false);
    if (!answer.ok) {
      setCode('');
      refused(answer.refusal);
      return;
    }
    const app = parseAskingApp(answer.value);
    if (app === null) {
      setCode('');
      setError(fromComputer('Something went wrong. Try again.'));
      return;
    }
    setAsked(app);
    setStage('ask');
  };

  const deny = (): void => {
    // Also when this doesn't arrive, closing the window ends the sign-in.
    void callOutsideApps(machine, { op: 'decide', windowId: windowId.current, code, yes: false });
    onClose();
  };

  const approve = async (): Promise<void> => {
    if (busy || !mayBeGranted(grant)) return;
    const mine = turn.current;
    const id = windowId.current;
    setBusy(true);
    setError(null);
    const told = await callOutsideApps(machine, pickParams(kind, grant));
    if (turn.current !== mine) return;
    const decided = told.ok
      ? await callOutsideApps(machine, { op: 'decide', windowId: id, code, yes: true }, confirmReason())
      : told;
    if (turn.current !== mine) return;
    setBusy(false);
    if (!decided.ok) {
      refused(decided.refusal);
      return;
    }
    windowId.current = null;
    setStage('finishing');
    await waitForApp(state.apps, mine);
  };

  /** The app is connected once it fetched its sign-in, a moment after the yes. */
  const waitForApp = async (before: readonly OutsideApp[], mine: number): Promise<void> => {
    for (let left = FINISH_TRIES; left > 0; left -= 1) {
      await new Promise((resolve) => setTimeout(resolve, FINISH_EVERY_MS));
      if (turn.current !== mine) return;
      const answer = await changeOutsideApps(machine, { op: 'read' });
      if (turn.current !== mine) return;
      if (!answer.ok) continue;
      setState(answer.value);
      onState(answer.value);
      const app = newApp(before, answer.value.apps);
      if (app !== null) {
        setConnected(app);
        setStage('done');
        return;
      }
    }
    setError(OutsideAppsCopy.notFinished);
    setOffer('startAgain');
  };

  /** The other way than the one in use, with the address typed for it. */
  const otherWay = () => (state.own ? { way: 'tunnel' } : { way: 'own', address: ownAddress.trim() });

  const takeOffer = async (taken: Offer): Promise<void> => {
    if (taken === 'moveApps') return open(kind, grant, { ...otherWay(), moveApps: true });
    if (taken === 'startAgain') {
      // From the least again, as a new page.
      setGrant(LEAST);
      return open(kind, LEAST, {});
    }
    if (busy) return;
    const mine = turn.current;
    setBusy(true);
    setError(null);
    setOffer(null);
    const answer = await changeOutsideApps(machine, { op: 'newAddress' });
    if (turn.current !== mine) return;
    setBusy(false);
    if (answer.ok) setRetry((count) => count + 1);
    else refused(answer.refusal);
  };
  // A new address first, then the sign-in again: `open` has to see that nothing is busy any more.
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (retry > 0) void open(kind, grant, {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [retry]);

  const row = useMemo(() => state.kinds.find((entry) => entry.id === kind) ?? null, [state.kinds, kind]);
  const other = kind === 'other' || row === null;
  const name = other ? OutsideAppsCopy.theApp : row.name;
  const copy = (text: string): void => {
    void Clipboard.setStringAsync(text);
    setCopied(true);
  };

  const title =
    stage === 'pick'
      ? OutsideAppsCopy.pickTitle
      : stage === 'ask' && asked !== null
        ? letItUse(asked.name)
        : stage === 'done' && connected !== null
          ? isConnected(connected.name)
          : stage === 'finishing' && asked !== null
            ? connectNamed(asked.name)
            : other
              ? OutsideAppsCopy.connectAnother
              : connectNamed(name);

  const copyBox = (shown: string) => (
    <View style={[styles.rowFrame, { padding: 12, gap: 10 }]}>
      <Text selectable={!broadcast} style={[styles.cardLabel, { fontFamily: SETUP_MONOSPACE, fontSize: 13 }]}>
        {broadcast ? MASK_HOST : shown}
      </Text>
      <DialogButton
        label={copied ? OutsideAppsCopy.copied : OutsideAppsCopy.copy}
        kind="neutral"
        onPress={() => copy(shown)}
      />
    </View>
  );

  const handoff = () => {
    const how = row?.handoff ?? null;
    const link = how?.link ?? null;
    const text = how?.copy ?? null;
    const label =
      how?.kind === 'open'
        ? openNamed(name)
        : how?.kind === 'copyMessage'
          ? copyMessageAndOpen(name)
          : copyAddressAndOpen(name);
    const steps = row?.steps ?? [];
    // An app without a button of its own needs the steps to see what to do.
    const alone = how === null || (how.kind === 'copyAddress' && link === null);
    return (
      <>
        {how !== null && how.commands.length > 0 ? (
          <>
            <Text style={styles.cardLabel}>{OutsideAppsCopy.runThis}</Text>
            {copyBox(how.commands.join('\n'))}
          </>
        ) : (
          copyBox(how?.kind === 'copyMessage' && text !== null ? text : state.url)
        )}
        {link !== null ? (
          <DialogButton
            label={label}
            kind="primary"
            onPress={() => {
              if (text !== null) copy(text);
              void Linking.openURL(link).catch(() => setError(fromComputer('Something went wrong. Try again.')));
            }}
          />
        ) : null}
        {row?.note != null ? <Caption>{fromComputer(row.note)}</Caption> : null}
        {steps.length === 0 ? null : byHand || alone ? (
          <View style={{ gap: 4 }}>
            {steps.map((step, index) => (
              <Caption key={step}>
                {steps.length > 1 ? `${index + 1}. ${fromComputer(step)}` : fromComputer(step)}
              </Caption>
            ))}
          </View>
        ) : (
          <DialogButton label={OutsideAppsCopy.byHand} kind="neutral" onPress={() => setByHand(true)} />
        )}
      </>
    );
  };

  const ownPart = () =>
    ownOpen ? (
      <View style={{ gap: 8 }}>
        <TextInput
          keyboardAppearance={appearance.light ? 'light' : 'dark'}
          style={styles.input}
          accessibilityLabel={OutsideAppsCopy.useOwn}
          placeholder="https://ghostex.example.com"
          placeholderTextColor={appearance.muted}
          autoCapitalize="none"
          autoCorrect={false}
          spellCheck={false}
          keyboardType="url"
          secureTextEntry={broadcast}
          autoFocus
          value={ownAddress}
          onChangeText={setOwnAddress}
          onSubmitEditing={() => {
            if (ownAddress.trim().length > 0) void open(kind, grant, otherWay());
          }}
        />
        <Caption>{proxyHas(state.ownPort)}</Caption>
        <DialogButton
          label={OutsideAppsCopy.useIt}
          kind="neutral"
          busy={busy}
          disabled={ownAddress.trim().length === 0}
          onPress={() => void open(kind, grant, otherWay())}
        />
      </View>
    ) : (
      <DialogButton
        label={state.own ? OutsideAppsCopy.useTunnel : OutsideAppsCopy.useOwn}
        kind="neutral"
        onPress={() => (state.own ? void open(kind, grant, otherWay()) : setOwnOpen(true))}
      />
    );

  const body = () => {
    switch (stage) {
      case 'pick':
        return (
          <SettingsGroup>
            {state.kinds.map((entry) => (
              <LinkRow
                key={entry.id}
                title={entry.id === 'other' ? OutsideAppsCopy.anotherApp : entry.name}
                verbatim={entry.id !== 'other'}
                icon={<AppLogo kind={entry.id === 'other' ? null : entry.id} />}
                onPress={() => pick(entry.id)}
              />
            ))}
          </SettingsGroup>
        );
      case 'opening':
        // The tunnel didn't open: the user's own address may still do.
        return busy ? <Waiting text={OutsideAppsCopy.gettingAddress} /> : ownPart();
      case 'hand':
        return (
          <>
            {handoff()}
            <Text style={[styles.cardLabel, { marginTop: 8 }]}>{OutsideAppsCopy.typeCode}</Text>
            <TextInput
              keyboardAppearance={appearance.light ? 'light' : 'dark'}
              style={[
                styles.input,
                { minHeight: 56, fontFamily: SETUP_MONOSPACE, fontSize: 26, letterSpacing: 8, textAlign: 'center' },
              ]}
              accessibilityLabel={OutsideAppsCopy.codeLabel}
              autoCapitalize="characters"
              autoCorrect={false}
              autoComplete="off"
              spellCheck={false}
              editable={!checking}
              value={code}
              onChangeText={typed}
            />
            {checking ? <ActivityIndicator size="small" color={appearance.foreground} /> : null}
            {state.letsInAgain.length > 0 ? <Caption>{theseCanAgain(state.letsInAgain.join(', '))}</Caption> : null}
            <Caption>{state.own ? OutsideAppsCopy.comesFromYou : OutsideAppsCopy.comesFromTunnel}</Caption>
            {ownPart()}
          </>
        );
      case 'ask':
        return asked === null ? null : (
          <>
            <Caption>{signsInFrom(asked.returnHost)}</Caption>
            {asked.unusualHost ? (
              <NoticeCard
                tone="error"
                icon="alert-triangle"
                title={OutsideAppsCopy.unusual}
                detail={unusualHost(name, asked.returnHost)}
              />
            ) : null}
            <GrantFields
              grant={grant}
              offered={state.projects ?? []}
              computers={computers}
              locked={busy}
              onChange={setGrant}
            />
            <Caption>{OutsideAppsCopy.never}</Caption>
          </>
        );
      case 'finishing':
        return error === null ? <Waiting text={OutsideAppsCopy.waiting} /> : null;
      case 'done':
        return connected === null ? null : <Text style={styles.cardLabel}>{whatToAsk(connected.level)}</Text>;
    }
  };

  const buttons = () => {
    if (offer !== null) {
      const label =
        offer === 'moveApps'
          ? OutsideAppsCopy.changeAnyway
          : offer === 'newAddress'
            ? OutsideAppsCopy.newAddress
            : OutsideAppsCopy.startAgain;
      return (
        <DialogButtons>
          <DialogButton label={label} kind="primary" busy={busy} onPress={() => void takeOffer(offer)} />
          <DialogButton label={OutsideAppsCopy.cancel} kind="neutral" onPress={onClose} />
        </DialogButtons>
      );
    }
    if (stage === 'ask') {
      return (
        <DialogButtons>
          <DialogButton
            label={OutsideAppsCopy.approve}
            kind="primary"
            busy={busy}
            disabled={!mayBeGranted(grant)}
            onPress={() => void approve()}
          />
          <DialogButton label={OutsideAppsCopy.deny} kind="neutral" disabled={busy} onPress={deny} />
        </DialogButtons>
      );
    }
    return stage === 'done' ? (
      <DialogButtons>
        <DialogButton label={OutsideAppsCopy.done} kind="primary" onPress={onClose} />
      </DialogButtons>
    ) : null;
  };

  return (
    <>
      <BackRow label={OutsideAppsCopy.back} onPress={onClose} />
      <SettingsSection name="settings:outsideApps:connect">
        <SectionHeader title={title} />
        <View style={{ gap: 12 }}>
          {body()}
          {error !== null ? <NoticeCard tone="error" title={OutsideAppsCopy.failed} detail={error} /> : null}
          {buttons()}
        </View>
      </SettingsSection>
    </>
  );
}
