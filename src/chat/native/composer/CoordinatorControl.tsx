import { Glyph } from './icons';
import { useEffect, useRef, useState } from 'react';
import {
  CoordinatorWorkKinds,
  HereLine,
  TextAction,
  type WorkKindsChange,
} from '../../../screens/settings/CoordinatorWorkKinds';
import {
  Caption,
  PickerRow,
  READABLE_COLUMN,
  SectionHeader,
  SegmentedRow,
  SettingsGroup,
  SettingsRowGroup,
  ToggleRow,
  useSettingsStyles,
} from '../../../screens/settings/SettingsControls';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  type ScrollViewInstance,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import Modal from '../../../components/common/AppModal';
import MarkdownBox from '../../../components/common/MarkdownBox';
import KeyboardAvoidingContainer from '../../../components/common/keyboard/KeyboardAvoidingContainer';
import { useKeyboardTop } from '../../../components/common/keyboard/keyboardFrame';
import { useModalSafeArea } from '../../../components/common/modalSafeArea';
import { useModalFadeMount } from '../../../components/common/useSheetMount';
import { sessionChatRpc } from '../../rust/transport';
import type { MachineConnectionTarget } from '../../../machines/credentials';
import { pairingEpoch, samePairing } from '../../../machines/pairingEpoch';
import {
  getCachedControlPanel,
  getDetailsMutationGen,
  recordControlPanelSnapshot,
  STANDING_TRIGGERS,
  type StandingRule,
  type StandingRuleTrigger,
} from '../../../coordinators/coordinatorCache';
import {
  agentName,
  COMPUTER_RULES,
  computerWords,
  dropKind,
  kindsOf,
  kindTitle,
  LOW_USAGE,
  ownRowChanges,
  panelRows,
  pickLabel,
  putKind,
  ROW_KEYS,
  withOwnRows,
  type NoRoom,
  type OwnRows,
  type WorkKind,
} from '../../../coordinators/workKinds';
import { useTranscriptTheme } from '../transcript/theme';
import { useAppearance } from '../../../theme/useAppearance';
import { shortDayAndClock, useHour24 } from '../../../time/clock';
import { useHoldAutoReload } from '../../../updates/reloadRestore';

const checks = {
  workItems: 'Work items',
  inboxAndPages: 'Inbox and Live pages',
  autoHeal: 'Automatic recovery',
  reminders: 'Follow-up reminders',
  replyLengthCheck: 'Check reply length',
  blockSubagents: 'Keep work in Ghostex threads',
  stepLines: 'Updates in the chat',
};
type Check = keyof typeof checks;
type Config = {
  profile: string;
  mode: string;
  sections: Record<string, string>;
  workerRules: string | null;
  customPrompt: string | null;
  extraRules: string | null;
} & Partial<OwnRows> &
  Record<Check, boolean | null>;
export type CoordinatorDraft = {
  config: Config;
  goal: string;
  instructions: string;
  memory: string[];
  firstRequest: string;
  standingRules?: StandingRule[];
  sharedMemory?: string[];
  sharedStandingRules?: StandingRule[];
};
type Option = { value: string; label: string };
/** A switch the coordinator or the user changed without a review (`panel set`), newest first. */
type Change = {
  number: number;
  at: string;
  by: string;
  label: string;
  isOn: boolean;
  undoneAt: string;
  undoneBy: string;
  canUndo: boolean;
};
type Page = {
  draft: CoordinatorDraft;
  revision: string;
  profiles: Record<string, Config>;
  pending: { id?: string; draft?: CoordinatorDraft; revision?: string };
  defaults: Omit<Config, 'sections' | keyof OwnRows> & {
    sections: { id: string; label: string; body: string }[];
    firstLine: string;
    continueWorkers?: boolean;
    closeFinished?: boolean;
  };
  agents: { agentId: string; name: string; icon?: string }[];
  /** Settings' own rows; without `allKinds` on a computer with an older Ghostex. */
  shared?: {
    allKinds?: WorkKind[];
    carryOn?: boolean;
    lowUsage?: { choice?: string; otherAgent?: string | null };
  };
  /** Settings' rule for each computer. */
  computerRules?: { serverId?: string; name: string; rule: string; local?: boolean; offline?: boolean }[];
  noRoom?: NoRoom[];
  /** Absent on a computer with an older Ghostex. */
  changes?: Change[];
  stamp?: string;
};
const tabs = [
  'Thread models',
  'Goal & instructions',
  'Memory',
  'Playbook',
  'First message',
  'Worker prompt',
  'Tools & checks',
  'Preview',
] as const;
const destinations = tabs.map((label, value) => ({
  label,
  value,
  detail: value < 3 ? 'Coordinator' : value < 6 ? 'Instructions' : 'Advanced',
}));

const plainObject = (v: unknown): v is Record<string, unknown> =>
  Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** What tells one rule of a list from the others: a standing rule's or a kind of work's id. Null for any other list item. */
function ruleKey(item: unknown): string | null {
  if (!plainObject(item)) return null;
  return typeof item.id === 'string' && item.id.trim() ? 'id ' + item.id.trim() : null;
}

/** A panel's answer with the rows of Settings written down in every draft of it. */
function withAllOwnRows(page: Page): Page {
  if (page.shared?.allKinds === undefined) return page;
  const draft = (of: CoordinatorDraft): CoordinatorDraft => ({ ...of, config: withOwnRows(of.config) });
  return {
    ...page,
    draft: draft(page.draft),
    pending: page.pending?.draft === undefined ? page.pending : { ...page.pending, draft: draft(page.pending.draft) },
    profiles: Object.fromEntries(Object.entries(page.profiles).map(([name, config]) => [name, withOwnRows(config)])),
  };
}

const sameRule = (list: unknown[], item: unknown) => {
  const wanted = ruleKey(item);
  return wanted === null ? undefined : list.find((other) => ruleKey(other) === wanted);
};

/** `draft` with what changed from `old` to `latest` taken over wherever the user had not edited it. */
function rebase(old: unknown, draft: unknown, latest: unknown): unknown {
  if (plainObject(draft) && plainObject(latest)) {
    const was = plainObject(old) ? old : {};
    const out: Record<string, unknown> = {};
    for (const k of new Set([...Object.keys(draft), ...Object.keys(latest)])) {
      if (!(k in draft) && k in was) continue; // Removed by the user.
      if (!(k in latest) && k in draft && same(draft[k], was[k])) continue;
      out[k] = rebase(was[k], draft[k], latest[k]);
    }
    return out;
  }
  if (same(draft, old)) return latest;
  // A list both changed: the user's, without what was taken out meanwhile and with what was added.
  if (Array.isArray(old) && Array.isArray(draft) && Array.isArray(latest)) {
    const has = (list: unknown[], item: unknown) => list.some((other) => same(other, item));
    return [
      ...draft
        .filter((item) => has(latest, item) || !has(old, item) || sameRule(latest, item) !== undefined)
        .map((item) => {
          const was = sameRule(old, item);
          const now = sameRule(latest, item);
          return was !== undefined && now !== undefined ? rebase(was, item, now) : item;
        }),
      // A rule the user removed or renamed stays that way.
      ...latest.filter(
        (item) =>
          !has(old, item) &&
          !has(draft, item) &&
          sameRule(old, item) === undefined &&
          sameRule(draft, item) === undefined,
      ),
    ];
  }
  return draft;
}

const changeTitle = (c: Change) => c.label + ' turned ' + (c.isOn ? 'on' : 'off');
const who = (by: string) => (by === 'you' ? 'you' : 'this coordinator');
const clock = (at: string) => shortDayAndClock(new Date(at));
const changeDetail = (c: Change) =>
  'By ' +
  who(c.by) +
  ' · ' +
  clock(c.at) +
  (c.undoneAt ? ' · Undone by ' + who(c.undoneBy) + ' · ' + clock(c.undoneAt) : '');

/** How often an open panel asks whether something changed. */
const WATCH_EVERY_MS = 3000;
/** Delay before showing a loading spinner on a cold uncached open so fast reads never flash. */
const CONTROL_LOADING_DELAY_MS = 250;

function diff(a: unknown, b: unknown, key = ''): string[] {
  if (a === b) return [];
  if ((a && typeof a === 'object') || (b && typeof b === 'object')) {
    const left = (a ?? {}) as Record<string, unknown>,
      right = (b ?? {}) as Record<string, unknown>;
    return [...new Set([...Object.keys(left), ...Object.keys(right)])].flatMap((k) =>
      diff(left[k], right[k], key + ' ' + k),
    );
  }
  const keyName = key.trim();
  return [keyName + '\n' + String(a ?? 'Inherit') + ' → ' + String(b ?? 'Inherit')];
}

// Measure inside the modal. An iOS page sheet already starts below the
// clock, while the same presentation fills the Android window.
function ControlPanelPage({ children }: React.PropsWithChildren) {
  const styles = useSettingsStyles();
  const { bottom } = useModalSafeArea();
  const keyboardTop = useKeyboardTop();
  return (
    <KeyboardAvoidingContainer
      safeAreaTop
      style={[styles.container, { paddingBottom: keyboardTop === null ? bottom : 0 }]}
    >
      {children}
    </KeyboardAvoidingContainer>
  );
}

type CoordinatorControlProps = {
  machine: MachineConnectionTarget;
  projectId: string;
  sessionId: string;
  initial?: CoordinatorDraft;
  onDraft: (d: CoordinatorDraft) => void;
  onAsk: (request: string) => void;
};

function seedCachedControlPanel(
  machineId: string,
  projectId: string,
  sessionId: string,
  initial?: CoordinatorDraft,
): { page: Page; draft: CoordinatorDraft } | null {
  const cached = getCachedControlPanel<Page>(machineId, projectId, sessionId);
  if (cached === null) return null;
  const page = withAllOwnRows({ ...cached, draft: initial ?? cached.draft });
  return { page, draft: page.draft };
}

export function CoordinatorControl(props: CoordinatorControlProps) {
  const P = useTranscriptTheme();
  const [open, setOpen] = useState(false);
  const { mounted, done } = useModalFadeMount(open);
  const triggerLabel = props.initial ? 'Control panel · Edited' : 'Control panel';
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={triggerLabel}
        accessibilityHint="Edit thread models, profiles, memory and instructions"
        hitSlop={4}
        style={({ pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          flexShrink: 0,
          gap: 5,
          height: 25,
          paddingHorizontal: 8,
          paddingVertical: 2,
          borderRadius: 999,
          borderWidth: 1,
          borderColor: P.ink(0.1),
          backgroundColor: pressed ? P.ink(0.08) : 'transparent',
        })}
        onPress={() => setOpen(true)}
      >
        <Glyph name="coordinator-crown-points" size={14} color={P.cardMuted} />
      </Pressable>
      {mounted ? (
        <CoordinatorControlModal
          {...props}
          open={open}
          onClose={() => setOpen(false)}
          onDismiss={done}
        />
      ) : null}
    </>
  );
}

function CoordinatorControlModal({
  machine,
  projectId,
  sessionId,
  initial,
  onDraft,
  onAsk,
  open,
  onClose,
  onDismiss,
}: CoordinatorControlProps & {
  open: boolean;
  onClose: () => void;
  onDismiss: () => void;
}) {
  useHour24();
  const P = useTranscriptTheme();
  const { background } = useAppearance();
  const styles = useSettingsStyles();
  const scroll = useRef<ScrollViewInstance>(null);
  const [initialSeed] = useState(() => seedCachedControlPanel(machine.id, projectId, sessionId, initial));
  const [busy, setBusy] = useState(false),
    [loadingVisible, setLoadingVisible] = useState(false),
    [error, setError] = useState(''),
    [tab, setTab] = useState(0),
    [picker, setPicker] = useState(''),
    [ask, setAsk] = useState(''),
    [profile, setProfile] = useState(''),
    [review, setReview] = useState(false),
    [proposal, setProposal] = useState(false),
    [page, setPage] = useState<Page | undefined>(() => initialSeed?.page),
    [draft, setDraft] = useState<CoordinatorDraft | undefined>(() => initialSeed?.draft),
    [section, setSection] = useState(''),
    [guide, setGuide] = useState(''),
    [worker, setWorker] = useState(''),
    [tryKind, setTryKind] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const openSeqRef = useRef(0);
  const pendingRefreshRef = useRef(false);
  const loadingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const live = useRef({ open, busy, page, draft, proposal, openSeq: openSeqRef.current });
  live.current = { open, busy, page, draft, proposal, openSeq: openSeqRef.current };
  useHoldAutoReload(open, 'coordinator-control');
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      openSeqRef.current += 1;
      if (loadingTimerRef.current !== null) {
        clearTimeout(loadingTimerRef.current);
        loadingTimerRef.current = null;
      }
    };
  }, []);
  useEffect(() => {
    if (open) scroll.current?.scrollTo({ y: 0, animated: false });
  }, [open, tab, review, error]);

  const clearLoadingTimer = () => {
    if (loadingTimerRef.current !== null) {
      clearTimeout(loadingTimerRef.current);
      loadingTimerRef.current = null;
    }
  };
  const scheduleLoadingIndicator = (seq: number) => {
    clearLoadingTimer();
    setLoadingVisible(false);
    loadingTimerRef.current = setTimeout(() => {
      loadingTimerRef.current = null;
      if (mountedRef.current && live.current.open && live.current.openSeq === seq && !live.current.page) {
        setLoadingVisible(true);
      }
    }, CONTROL_LOADING_DELAY_MS);
  };
  const closePanel = () => {
    openSeqRef.current += 1;
    pendingRefreshRef.current = false;
    clearLoadingTimer();
    setLoadingVisible(false);
    setBusy(false);
    live.current = { ...live.current, open: false, busy: false, openSeq: openSeqRef.current };
    onClose();
  };

  const missingRevision = Boolean(sessionId) && (!page?.revision || page.revision.trim().length === 0);

  const request = (op: string, more: object = {}) =>
    sessionChatRpc(machine, 'coordinatorControlPanel', { op, projectId, sessionId, ...more });
  /** Reads the panel again and keeps the user's unsaved edits. */
  const refresh = async (
    seen: string | undefined,
    options: { openSeq?: number; clearErrorOnStart?: boolean } = {},
  ) => {
    const seq = options.openSeq ?? openSeqRef.current;
    const startedDetailsGen = getDetailsMutationGen(machine.id, projectId, sessionId);
    const startedPairing = pairingEpoch(machine.id);
    if (options.clearErrorOnStart || missingRevision) setError('');
    const answer = await request('read', { room: true });
    if (!mountedRef.current || !samePairing(machine.id, startedPairing)) return;
    const now = live.current;
    if (answer.error !== null) {
      if (!now.open || now.openSeq !== seq) return;
      if (now.busy) {
        pendingRefreshRef.current = true;
        return;
      }
      // When cached data lacks a revision to save against, expose the refresh failure so the user
      // gets a draft-preserving Try again control.
      if (Boolean(sessionId) && (!now.page?.revision || now.page.revision.trim().length === 0)) {
        setError(answer.error.message);
      }
      return;
    }
    const read = answer.result as Page;
    if (!read?.draft) return;
    const latest = withAllOwnRows(read);
    recordControlPanelSnapshot(machine.id, projectId, sessionId, latest, {
      fromSave: false,
      startedDetailsGen,
      startedPairing,
    });
    if (!now.open || now.openSeq !== seq) return;
    // If another user request (e.g. Preview) is in flight, defer a fresh read until it finishes
    // so a cleared revision/stamp is never left stranded.
    if (now.busy) {
      pendingRefreshRef.current = true;
      return;
    }
    if (!now.page || !now.draft || now.page.stamp !== seen) return;
    pendingRefreshRef.current = false;
    setError('');
    const latestForState = !sessionId && initial ? withAllOwnRows({ ...latest, draft: initial }) : latest;
    if (now.proposal && latestForState.pending.id !== now.page.pending.id) {
      setProposal(false);
      setReview(false);
      // What the user edited on top of it stays.
      const next = rebase(now.page.pending.draft, now.draft, latestForState.draft) as CoordinatorDraft;
      setDraft(next);
    } else if (now.proposal && latestForState.pending.draft && same(now.draft, now.page.pending.draft)) {
      setDraft(latestForState.pending.draft);
    } else {
      const next = rebase(now.page.draft, now.draft, latestForState.draft) as CoordinatorDraft;
      setDraft(next);
    }
    setPage(latestForState);
  };
  const undo = async (number: number) => {
    if (live.current.busy) return;
    const seq = openSeqRef.current;
    setBusy(true);
    live.current = { ...live.current, busy: true };
    setError('');
    try {
      const answer = await request('undo', { number });
      if (answer.error !== null) throw Error(answer.error.message);
    } catch (e) {
      if (mountedRef.current && openSeqRef.current === seq) setError(String(e));
    } finally {
      if (mountedRef.current && openSeqRef.current === seq) {
        setBusy(false);
        live.current = { ...live.current, busy: false };
      }
    }
    if (mountedRef.current && live.current.open && openSeqRef.current === seq) {
      await refresh(live.current.page?.stamp, { openSeq: seq }).catch(() => {});
    }
  };
  // Shows what the coordinator (or another device) changes while the panel is open.
  const watched = open && Boolean(sessionId) && Boolean(page?.stamp);
  useEffect(() => {
    if (!watched) return;
    let asking = false;
    const timer = setInterval(() => {
      const seen = live.current.page?.stamp;
      const seq = live.current.openSeq;
      if (asking || live.current.busy || !seen) return;
      asking = true;
      request('stamp')
        .then((answer) => {
          if (answer.error === null && (answer.result as { stamp: string }).stamp !== seen) {
            return refresh(seen, { openSeq: seq });
          }
        })
        .catch(() => {})
        .finally(() => {
          asking = false;
        });
    }, WATCH_EVERY_MS);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [watched, projectId, sessionId]);

  const call = async (op: string, forcedSeq?: number) => {
    if (live.current.busy) return;
    if (op === 'save' && missingRevision) return;
    const seq = forcedSeq ?? openSeqRef.current;
    const startedDetailsGen = getDetailsMutationGen(machine.id, projectId, sessionId);
    const startedPairing = pairingEpoch(machine.id);
    setBusy(true);
    live.current = { ...live.current, busy: true };
    setError('');
    if (op === 'read' && !live.current.page) {
      scheduleLoadingIndicator(seq);
    }
    let closing = false;
    let refreshNow = false;
    try {
      const answer = await sessionChatRpc(machine, 'coordinatorControlPanel', {
        op,
        projectId,
        sessionId,
        revision: page?.revision,
        proposalId: page?.pending.id,
        draft,
        name: profile,
        ...(op === 'read' ? { room: true } : {}),
      });
      if (!mountedRef.current || !samePairing(machine.id, startedPairing)) return;
      clearLoadingTimer();
      setLoadingVisible(false);
      if (answer.error !== null) throw Error(answer.error.message);
      const result = answer.result as Page & { guide: string; worker: string };
      if (op === 'read') {
        if (!result?.draft) throw Error('Update Ghostex on this computer to use the control panel.');
        recordControlPanelSnapshot(machine.id, projectId, sessionId, result, {
          fromSave: false,
          startedDetailsGen,
          startedPairing,
        });
        if (!live.current.open || openSeqRef.current !== seq) return;
        pendingRefreshRef.current = false;
        const nextPage = withAllOwnRows({ ...result, draft: initial ?? result.draft });
        const base = nextPage.draft;
        live.current = { ...live.current, page: nextPage, draft: base, proposal: false };
        setPage(nextPage);
        setDraft(base);
        setReview(false);
        setProposal(false);
        setTab(0);
        setPicker('');
        setTryKind(null);
        setProfile('');
        setSection('');
      } else if (op === 'preview') {
        if (!live.current.open || openSeqRef.current !== seq) return;
        setGuide(result.guide);
        setWorker(result.worker);
      } else if (op === 'saveProfile' && page && draft) {
        const nextPage = withAllOwnRows({ ...page, profiles: result.profiles });
        // In new-coordinator draft mode (`!sessionId`), keep the server's cached default draft
        // rather than persisting the private `initial` launch draft into the shared cache.
        const cachedDraft = !sessionId
          ? (getCachedControlPanel<Page>(machine.id, projectId, sessionId)?.draft ?? page.draft)
          : page.draft;
        recordControlPanelSnapshot(
          machine.id,
          projectId,
          sessionId,
          { ...nextPage, draft: cachedDraft },
          {
            fromSave: false,
            startedDetailsGen,
            startedPairing,
          },
        );
        if (!live.current.open || openSeqRef.current !== seq) return;
        const nextDraft: CoordinatorDraft = { ...draft, config: { ...draft.config, profile: profile.trim() } };
        live.current = { ...live.current, page: nextPage, draft: nextDraft };
        setPage(nextPage);
        setDraft(nextDraft);
        setProfile('');
        setPicker('');
      } else if (op === 'dismiss' && page) {
        const hasStamp = typeof result?.stamp === 'string' && result.stamp.length > 0;
        const nextPage: Page = {
          ...page,
          pending: {},
          ...(hasStamp ? { stamp: result.stamp } : {}),
        };
        if (!hasStamp) refreshNow = true;
        recordControlPanelSnapshot(machine.id, projectId, sessionId, nextPage, {
          fromSave: false,
          startedDetailsGen,
          startedPairing,
        });
        if (!live.current.open || openSeqRef.current !== seq) return;
        const nextDraft = proposal ? page.draft : live.current.draft;
        live.current = { ...live.current, page: nextPage, draft: nextDraft, proposal: false };
        setPage(nextPage);
        if (proposal) setDraft(page.draft);
        setReview(false);
        setProposal(false);
      } else {
        closing = true;
        if (op === 'validate') {
          onDraft(result.draft);
        } else if (op === 'save') {
          // Only cache the saved snapshot when the server returns canonical persisted `draft` +
          // `revision` (including server-assigned standing rule IDs). Against an older server that
          // omits them, invalidate both caches so the next open loads canonical state.
          if (
            page &&
            plainObject(result?.draft) &&
            typeof result?.revision === 'string' &&
            result.revision.length > 0
          ) {
            const savedPage: Page = {
              ...page,
              pending: {},
              draft: result.draft,
              revision: result.revision,
              stamp: typeof result.stamp === 'string' && result.stamp.length > 0 ? result.stamp : undefined,
            };
            recordControlPanelSnapshot(machine.id, projectId, sessionId, savedPage, {
              fromSave: true,
              startedPairing,
            });
          } else {
            recordControlPanelSnapshot(machine.id, projectId, sessionId, null, {
              fromSave: true,
              startedPairing,
            });
          }
        }
        if (openSeqRef.current === seq) closePanel();
      }
    } catch (e) {
      if (mountedRef.current && openSeqRef.current === seq) {
        clearLoadingTimer();
        setLoadingVisible(false);
        if (live.current.open) setError(String(e));
      }
    } finally {
      if (mountedRef.current && openSeqRef.current === seq) {
        setBusy(false);
        live.current = { ...live.current, busy: false };
      }
    }
    if (!closing && mountedRef.current && live.current.open && openSeqRef.current === seq) {
      if (refreshNow || pendingRefreshRef.current) {
        pendingRefreshRef.current = false;
        void refresh(live.current.page?.stamp, { openSeq: seq });
      }
    }
  };
  const openedOnceRef = useRef(false);
  useEffect(() => {
    if (!open) {
      openSeqRef.current += 1;
      pendingRefreshRef.current = false;
      clearLoadingTimer();
      setLoadingVisible(false);
      setBusy(false);
      live.current = { ...live.current, open: false, busy: false, openSeq: openSeqRef.current };
      return;
    }
    const seq = ++openSeqRef.current;
    pendingRefreshRef.current = false;
    if (!openedOnceRef.current) {
      openedOnceRef.current = true;
      live.current = { ...live.current, open: true, busy: false, openSeq: seq };
      if (live.current.page !== undefined) {
        // Cached data renders immediately on Frame 0; refresh quietly in place while preserving edits.
        void refresh(live.current.page.stamp, { openSeq: seq, clearErrorOnStart: true });
      } else {
        scheduleLoadingIndicator(seq);
        void call('read', seq);
      }
      return;
    }
    const seeded = seedCachedControlPanel(machine.id, projectId, sessionId, initial);
    setError('');
    setReview(false);
    setProposal(false);
    setTab(0);
    setPicker('');
    setTryKind(null);
    setProfile('');
    setSection('');
    setGuide('');
    setWorker('');
    clearLoadingTimer();
    setLoadingVisible(false);
    setBusy(false);
    if (seeded !== null) {
      setPage(seeded.page);
      setDraft(seeded.draft);
      live.current = {
        open: true,
        busy: false,
        page: seeded.page,
        draft: seeded.draft,
        proposal: false,
        openSeq: seq,
      };
      // Cached data renders immediately on Frame 0; refresh quietly in place while preserving edits.
      void refresh(seeded.page.stamp, { openSeq: seq, clearErrorOnStart: true });
    } else {
      setPage(undefined);
      setDraft(undefined);
      live.current = {
        open: true,
        busy: false,
        page: undefined,
        draft: undefined,
        proposal: false,
        openSeq: seq,
      };
      scheduleLoadingIndicator(seq);
      void call('read', seq);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  // Long text scrolls in its own box, so the page's title and buttons keep their place.
  const readingHeight = useWindowDimensions().height * 0.5;
  const label = (s: string, muted = false) =>
    muted ? (
      <Caption>{s}</Caption>
    ) : (
      <Text selectable style={styles.cardLabel}>
        {s}
      </Text>
    );
  const button = (s: string, press: () => void, active = false, key = s, disabled = false) => {
    const off = busy || disabled;
    return (
      <Pressable
        key={key}
        accessibilityRole="button"
        accessibilityLabel={s}
        disabled={off}
        onPress={press}
        style={({ pressed }) => [
          styles.row,
          { flexShrink: 1, justifyContent: 'center' },
          (active || pressed) && styles.rowPressed,
          off && styles.rowDisabled,
        ]}
      >
        <Text style={[styles.cardLabel, active && { fontWeight: '600' }]}>{s}</Text>
      </Pressable>
    );
  };
  const action = (title: string, onPress: () => void) => (
    <Pressable
      accessibilityRole="button"
      disabled={busy}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 44,
        justifyContent: 'center',
        paddingHorizontal: 4,
        opacity: busy || pressed ? 0.5 : 1,
      })}
    >
      <Text style={{ color: P.accent, fontSize: 15, fontWeight: '500' }}>{title}</Text>
    </Pressable>
  );
  const field = (s: string, update: (value: string) => void, placeholder = '') => (
    <TextInput
      multiline
      editable={!busy}
      value={s}
      onChangeText={update}
      placeholder={placeholder}
      placeholderTextColor={P.muted}
      style={[styles.card, styles.cardLabel, { minHeight: 64, fontSize: 16, textAlignVertical: 'top' }]}
    />
  );
  const menu = (name: string, items: Option[], value: string, choose: (v: string) => void) => (
    <View pointerEvents={busy ? 'none' : 'auto'}>
      <PickerRow
        label={name}
        options={items}
        value={value}
        onChange={(v) => {
          if (!busy) choose(v);
        }}
      />
      {!items.some((item) => item.value === value) ? <Caption>{value + ' · unavailable'}</Caption> : null}
    </View>
  );
  /** The rows that Settings has too, left to `ownRowChanges`. */
  const withoutRows = (of: CoordinatorDraft) => ({
    ...of,
    config: Object.fromEntries(
      Object.entries(of.config).filter(([key]) => !(ROW_KEYS as readonly string[]).includes(key)),
    ),
  });
  const computersOf = (data: Page) =>
    (data.computerRules ?? []).flatMap(({ serverId, name, offline = false, local = false }) =>
      serverId ? [{ id: serverId, name, offline, local }] : [],
    );
  const changes =
    open && page && draft
      ? [
          ...ownRowChanges(page.draft.config, draft.config, page.agents, computersOf(page)).map(
            ([title, before, after]) => title + '\n' + before + ' → ' + after,
          ),
          ...diff(withoutRows(page.draft), withoutRows(draft)),
        ]
      : [];
  /** The rows of Settings › Coordinators, as this coordinator uses them. */
  function threadModels(d: CoordinatorDraft, data: Page, pending: boolean) {
    const settings = data.shared?.allKinds === undefined ? undefined : kindsOf(data.shared);
    if (settings === undefined)
      return label("Update Ghostex on that computer to change this coordinator's thread models here.");
    const own = withOwnRows(d.config);
    const config = (patch: Partial<Config>) => {
      if (!busy) setDraft({ ...d, config: { ...d.config, ...patch } });
    };
    const rows = panelRows(settings, own.work);
    const computers = computersOf(data);
    const change = (next: WorkKindsChange) => {
      if (next.type === 'put') config({ work: putKind(settings, own.work, next.kind) });
      else if (next.type !== 'page') config({ work: dropKind(own.work, next.id) });
    };
    const low = data.shared?.lowUsage ?? {};
    const lowUsage = (patch: Partial<OwnRows['lowUsage']>) => config({ lowUsage: { ...own.lowUsage, ...patch } });
    const choice = own.lowUsage.choice ?? low.choice ?? 'ask';
    const carryOn = data.shared?.carryOn !== false;
    const rule = (id: string, next: { name: string; rule: string } | null) => {
      const { [id]: _, ...others } = own.computerRules;
      config({ computerRules: next === null ? others : { ...others, [id]: next } });
    };
    const here = (back: () => void) => (
      <View style={{ paddingHorizontal: 12, paddingBottom: 8 }}>
        <HereLine onUseSettings={back} />
      </View>
    );
    const used = rows.map((row) => row.kind).filter((kind) => kind.unused !== true);
    const tried = used.find((kind) => kind.id === tryKind);
    return (
      <>
        <SectionHeader
          title="Thread models"
          help="The same as in Settings. What you change here counts only in this coordinator."
        />
        <CoordinatorWorkKinds
          panel
          machine={machine}
          rows={rows}
          agents={data.agents}
          noRoom={data.noRoom}
          computers={computers}
          ownKinds
          lists
          disabled={busy}
          call={(method, params) => sessionChatRpc(machine, method, params)}
          onChange={change}
          onError={setError}
          onLeave={closePanel}
          footer={
            <>
              {sessionId && !changes.length && !pending ? (
                <TextAction label="Ask agent" onPress={() => setPicker(picker === 'ask' ? '' : 'ask')} />
              ) : null}
              <TextAction
                label="Try thread"
                onPress={() => setTryKind(tryKind === null ? (used[0]?.id ?? null) : null)}
              />
            </>
          }
        />
        {picker === 'ask' ? (
          <>
            {field(ask, setAsk, 'What should your coordinator change?')}
            {button('Add to chat', () => {
              if (ask.trim()) {
                onAsk(ask);
                closePanel();
                setAsk('');
              }
            })}
          </>
        ) : null}
        {tryKind !== null ? (
          <>
            {menu(
              'Kind of work',
              used.map((kind) => ({ value: kind.id, label: kindTitle(kind) })),
              tried?.id ?? used[0]?.id ?? '',
              setTryKind,
            )}
            {tried === undefined
              ? null
              : label(
                  tried.models.map(pickLabel).join(', ') +
                    ' · ' +
                    computerWords(tried.computer ?? '', computers) +
                    '\n' +
                    (tried.models.length < 2
                      ? 'A model you name in the chat takes priority.'
                      : tried.mostLeft === true
                        ? 'Starts with the one that has the most left to use before its reset.'
                        : 'Starts with the first that has room.'),
                  true,
                )}
          </>
        ) : null}
        <SectionHeader title="When usage runs low" />
        <SettingsGroup>
          {/* Only a list of models has a next one. */}
          {rows.some((row) => row.kind.models.length > 1) ? (
            <View>
              <ToggleRow
                label="Go on with the next model"
                help="When a thread's model runs out while it works, the thread goes on with the next model in its list. Off, it waits and you pick on its card."
                value={own.lowUsage.carryOn ?? carryOn}
                onValueChange={(on) => lowUsage({ carryOn: on === carryOn ? null : on })}
              />
              {own.lowUsage.carryOn !== null ? here(() => lowUsage({ carryOn: null })) : null}
            </View>
          ) : null}
          <View>
            <SegmentedRow
              label="When an agent runs low"
              options={LOW_USAGE}
              value={choice as (typeof LOW_USAGE)[number]['value']}
              onChange={(next) => lowUsage({ choice: next === (low.choice ?? 'ask') ? null : next })}
            />
            {own.lowUsage.choice !== null ? here(() => lowUsage({ choice: null })) : null}
          </View>
          {choice === 'switch' ? (
            <View>
              <PickerRow
                label="Switch to"
                dependent
                help="Each kind of work moves to this agent's model and effort for that kind."
                options={data.agents.map((agent) => ({
                  value: agent.agentId,
                  label: `${agentName(agent.name)}, matched by kind`,
                }))}
                value={own.lowUsage.otherAgent ?? low.otherAgent ?? null}
                onChange={(next) => lowUsage({ otherAgent: next === low.otherAgent ? null : next })}
              />
              {own.lowUsage.otherAgent !== null ? here(() => lowUsage({ otherAgent: null })) : null}
            </View>
          ) : null}
        </SettingsGroup>
        {computers.length > 0 ? (
          <>
            <SectionHeader title="Where threads run" help="When agents may start work on each computer." />
            <SettingsGroup>
              {(data.computerRules ?? []).map(({ serverId: id, name, rule: base }) =>
                id ? (
                  <View key={id}>
                    <PickerRow
                      label={name}
                      options={COMPUTER_RULES}
                      value={own.computerRules[id]?.rule ?? base}
                      onChange={(next) => rule(id, next === base ? null : { name, rule: next })}
                    />
                    {own.computerRules[id] !== undefined ? here(() => rule(id, null)) : null}
                  </View>
                ) : null,
              )}
            </SettingsGroup>
          </>
        ) : null}
      </>
    );
  }
  function content(d: CoordinatorDraft, data: Page) {
    const c = d.config,
      def = data.defaults,
      pending = data.pending.id && !proposal;
    // The coordinator's own latest change, on every page but the one that lists them all.
    const recent =
      tab !== 6 && !review
        ? data.changes?.find(
            (v) => v.by === 'coordinator' && v.canUndo && Date.now() - Date.parse(v.at) < 24 * 60 * 60 * 1000,
          )
        : undefined;
    const previewText = (picker === 'worker' ? [worker] : [d.goal, d.instructions, guide])
      .map((part) => part.trim())
      .filter((part) => part.length > 0)
      .join('\n\n');
    const config = (patch: Partial<Config>) => setDraft({ ...d, config: { ...c, ...patch } });
    const back = () => {
      setPicker('');
      setTryKind(null);
      setReview(false);
      setError('');
    };
    const own = withOwnRows(c);
    const here = (changed: boolean, back: () => void) =>
      changed ? (
        <View style={{ paddingHorizontal: 12, paddingBottom: 8 }}>
          <HereLine onUseSettings={() => !busy && back()} />
        </View>
      ) : null;
    /** A switch that Settings has too: the same value as there is none of its own. */
    const ownSwitch = (
      title: string,
      help: string | string[],
      base: boolean,
      value: boolean | null,
      set: (next: boolean | null) => void,
    ) => (
      <View>
        <ToggleRow
          label={title}
          help={help}
          value={value ?? base}
          onValueChange={(on) => !busy && set(on === base ? null : on)}
        />
        {here(value !== null, () => set(null))}
      </View>
    );
    const part = def.sections.find((s) => s.id === section) ?? def.sections[0];
    const prompt = (key: 'extraRules' | 'customPrompt' | 'workerRules') => (
      <>
        {field(c[key] ?? def[key] ?? '', (v) => config({ [key]: v }))}
        {button('Use inherited text', () => config({ [key]: null }))}
      </>
    );
    return (
      <>
        {!review ? (
          <>
            <SettingsRowGroup>
              <PickerRow
                label="Section"
                sheetTitle="Control panel"
                options={destinations}
                value={tab}
                onChange={(i) => {
                  if (busy) return;
                  back();
                  setTab(i);
                  if (i === 7) {
                    setGuide('');
                    setWorker('');
                    void call('preview');
                  }
                }}
              />
              <View style={{ height: 1, marginLeft: 12, backgroundColor: P.ink(0.1) }} />
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: picker === 'profiles' }}
                disabled={busy}
                onPress={() => setPicker(picker === 'profiles' ? '' : 'profiles')}
                style={({ pressed }) => [styles.row, styles.framed, pressed && styles.rowPressed]}
              >
                <Text style={styles.rowLabel}>Profiles</Text>
                <Text style={[styles.value, { flexShrink: 1 }]} numberOfLines={1}>
                  {c.profile || 'Save or switch'}
                </Text>
                <Glyph name={picker === 'profiles' ? 'chevron-up' : 'chevron-down'} size={18} color={P.cardMuted} />
              </Pressable>
            </SettingsRowGroup>
            {picker === 'profiles' ? (
              <>
                {label('Memory, goal, instructions and first message stay private.', true)}
                {Object.entries(data.profiles).map(([k, v]) =>
                  button(k, () => {
                    config(v);
                    back();
                    setTab(0);
                  }),
                )}
                {field(profile, setProfile, 'New profile name')}
                {button('Save profile', () => void call('saveProfile'))}
              </>
            ) : null}
          </>
        ) : null}
        {pending ? (
          <View style={[styles.card, { gap: 0, paddingBottom: 0 }]}>
            {label(
              data.pending.revision === data.revision
                ? 'Your coordinator suggested changes.'
                : 'Settings changed since this suggestion. It can no longer be applied.',
            )}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 12 }}>
              {!changes.length && data.pending.revision === data.revision
                ? action('Review suggestion', () => {
                    if (data.pending.draft) setDraft(data.pending.draft);
                    setProposal(true);
                    setReview(true);
                  })
                : null}
              {action('Dismiss suggestion', () => void call('dismiss'))}
            </View>
          </View>
        ) : null}
        {recent ? (
          <View style={[styles.card, { gap: 0, paddingBottom: 0 }]}>
            {label("Your coordinator's latest change: " + changeTitle(recent))}
            {action('See changes', () => {
              back();
              setTab(6);
            })}
          </View>
        ) : null}
        {review ? (
          <>
            <SectionHeader title={proposal ? 'Review agent changes' : 'Review changes'} />
            {changes.map((v, i) => (
              <View key={i}>{label(v)}</View>
            ))}
          </>
        ) : (
          <>
            {tab !== 0 ? <SectionHeader title={tabs[tab] ?? 'Coordinator'} /> : null}
            {tab === 0 ? threadModels(d, data, Boolean(pending)) : null}
            {tab === 1 ? (
              <>
                {label('Goal')}
                {field(d.goal, (goal) => setDraft({ ...d, goal }))}
                {label('Standing instructions')}
                {field(d.instructions, (instructions) => setDraft({ ...d, instructions }))}
              </>
            ) : null}
            {tab === 2 ? (
              <>
                {Array.isArray(d.sharedStandingRules) || Array.isArray(d.sharedMemory) ? (
                  <>
                    {label('Shared across this project')}
                    {label('Applies to every coordinator in this project automatically.', true)}
                    {Array.isArray(d.sharedStandingRules) ? (
                      <>
                        {d.sharedStandingRules.map((r, i) => {
                          const nextWhen = (): StandingRuleTrigger => {
                            const idx = STANDING_TRIGGERS.findIndex((t) => t.key === r.when);
                            return STANDING_TRIGGERS[(idx + 1) % STANDING_TRIGGERS.length]!.key;
                          };
                          const whenLabel =
                            STANDING_TRIGGERS.find((t) => t.key === r.when)?.label ?? 'Always';
                          return (
                            <View key={`psr:${i}:${r.id}`} style={styles.card}>
                              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                                {action(`When: ${whenLabel}`, () =>
                                  setDraft({
                                    ...d,
                                    sharedStandingRules: (d.sharedStandingRules ?? []).map((item, j) =>
                                      i === j ? { ...item, when: nextWhen() } : item,
                                    ),
                                  }),
                                )}
                                {!r.confirmed ? <Caption>Pending confirm</Caption> : null}
                                {action('Remove', () =>
                                  setDraft({
                                    ...d,
                                    sharedStandingRules: (d.sharedStandingRules ?? []).filter((_, j) => i !== j),
                                  }),
                                )}
                              </View>
                              {field(
                                r.text,
                                (v) =>
                                  setDraft({
                                    ...d,
                                    sharedStandingRules: (d.sharedStandingRules ?? []).map((item, j) =>
                                      i === j ? { ...item, text: v } : item,
                                    ),
                                  }),
                                'Rule every coordinator in this project should follow',
                              )}
                            </View>
                          );
                        })}
                        {button('+ Add shared rule', () =>
                          setDraft({
                            ...d,
                            sharedStandingRules: [
                              ...(d.sharedStandingRules ?? []),
                              { id: '', when: 'always', text: '', confirmed: true },
                            ],
                          }),
                        )}
                      </>
                    ) : null}
                    {Array.isArray(d.sharedMemory) ? (
                      <>
                        {d.sharedMemory.map((m, i) => (
                          <View key={`pm:${i}`}>
                            {field(
                              m,
                              (v) =>
                                setDraft({
                                  ...d,
                                  sharedMemory: (d.sharedMemory ?? []).map((n, j) => (i === j ? v : n)),
                                }),
                              'Shared project note',
                            )}
                            {button('Remove', () =>
                              setDraft({
                                ...d,
                                sharedMemory: (d.sharedMemory ?? []).filter((_, j) => i !== j),
                              }),
                            )}
                          </View>
                        ))}
                        {button('+ Add shared note', () =>
                          setDraft({ ...d, sharedMemory: [...(d.sharedMemory ?? []), ''] }),
                        )}
                      </>
                    ) : null}
                    {label('This coordinator')}
                  </>
                ) : null}
                {label('Private to this coordinator', true)}
                {Array.isArray(d.standingRules) ? (
                  <>
                    {d.standingRules.map((r, i) => {
                      const nextWhen = (): StandingRuleTrigger => {
                        const idx = STANDING_TRIGGERS.findIndex((t) => t.key === r.when);
                        return STANDING_TRIGGERS[(idx + 1) % STANDING_TRIGGERS.length]!.key;
                      };
                      const whenLabel =
                        STANDING_TRIGGERS.find((t) => t.key === r.when)?.label ?? 'Always';
                      return (
                        <View key={`sr:${i}:${r.id}`} style={styles.card}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                            {action(`When: ${whenLabel}`, () =>
                              setDraft({
                                ...d,
                                standingRules: (d.standingRules ?? []).map((item, j) =>
                                  i === j ? { ...item, when: nextWhen() } : item,
                                ),
                              }),
                            )}
                            {!r.confirmed ? <Caption>Pending confirm</Caption> : null}
                            {action('Remove', () =>
                              setDraft({
                                ...d,
                                standingRules: (d.standingRules ?? []).filter((_, j) => i !== j),
                              }),
                            )}
                          </View>
                          {field(
                            r.text,
                            (v) =>
                              setDraft({
                                ...d,
                                standingRules: (d.standingRules ?? []).map((item, j) =>
                                  i === j ? { ...item, text: v } : item,
                                ),
                              }),
                            'What this coordinator should always do',
                          )}
                        </View>
                      );
                    })}
                    {button('+ Add standing rule', () =>
                      setDraft({
                        ...d,
                        standingRules: [
                          ...(d.standingRules ?? []),
                          { id: '', when: 'always', text: '', confirmed: true },
                        ],
                      }),
                    )}
                  </>
                ) : null}
                {d.memory.map((m, i) => (
                  <View key={i}>
                    {field(m, (v) => setDraft({ ...d, memory: d.memory.map((n, j) => (i === j ? v : n)) }))}
                    {button('Remove', () => setDraft({ ...d, memory: d.memory.filter((_, j) => i !== j) }))}
                  </View>
                ))}
                {button('+ Add memory', () => setDraft({ ...d, memory: [...d.memory, ''] }))}
              </>
            ) : null}
            {tab === 3 ? (
              <>
                {menu(
                  'Playbook',
                  [
                    { value: '', label: 'Inherit · ' + def.mode },
                    { value: 'ghostex', label: 'Ghostex' },
                    { value: 'custom', label: 'Custom coordinator' },
                  ],
                  c.mode,
                  (mode) => config({ mode }),
                )}
                {(c.mode || def.mode) === 'custom' ? (
                  prompt('customPrompt')
                ) : (
                  <>
                    {part ? (
                      <>
                        {menu(
                          'Section',
                          def.sections.map((s) => ({ value: s.id, label: s.label })),
                          part.id,
                          setSection,
                        )}
                        {field(c.sections[part.id] ?? part.body, (v) =>
                          config({ sections: { ...c.sections, [part.id]: v } }),
                        )}
                        {button('Restore section', () => {
                          const sections = { ...c.sections };
                          delete sections[part.id];
                          config({ sections });
                        })}
                      </>
                    ) : null}
                    {label('Additional rules')}
                    {prompt('extraRules')}
                  </>
                )}
                {data.shared?.allKinds !== undefined ? (
                  <SettingsGroup>
                    {ownSwitch(
                      'Continue worker threads after Ghostex closes',
                      'Worker threads that were working when Ghostex or the computer closed continue by themselves when it starts again, compacting long ones first. Off, their coordinator asks you first with Continue and Not now.',
                      def.continueWorkers !== false,
                      own.continueWorkers,
                      (continueWorkers) => config({ continueWorkers }),
                    )}
                    {ownSwitch(
                      'Close finished workers',
                      [
                        "A worker's chat closes by itself two hours after it finishes. Anything it still needs from you goes to your Inbox first.",
                        'Pinned chats and chats with unmerged work stay open, and a closed chat opens again with its history.',
                      ],
                      def.closeFinished !== false,
                      own.closeFinished,
                      (closeFinished) => config({ closeFinished }),
                    )}
                  </SettingsGroup>
                ) : null}
              </>
            ) : null}
            {tab === 4 ? (
              <>
                {label(def.firstLine, true)}
                {sessionId
                  ? (
                    <>
                      {label('Already sent.', true)}
                      {d.firstRequest ? (
                        <View style={styles.card}>
                          <MarkdownBox text={d.firstRequest} breaks onChat maxHeight={readingHeight} />
                        </View>
                      ) : null}
                    </>
                  )
                  : field(
                      d.firstRequest,
                      (firstRequest) => setDraft({ ...d, firstRequest }),
                      'First request · before the text in chat',
                    )}
              </>
            ) : null}
            {tab === 5 ? prompt('workerRules') : null}
            {tab === 6 ? (
              <>
                {/* A computer on an older version refuses a switch it doesn't know. */}
                {(Object.keys(checks) as Check[]).filter((k) => k in def).map((k) => (
                  <View key={k}>
                    {menu(
                      checks[k],
                      [
                        { value: 'inherit', label: 'Inherit · ' + (def[k] ? 'On' : 'Off') },
                        { value: 'true', label: 'On' },
                        { value: 'false', label: 'Off' },
                      ],
                      String(c[k] ?? 'inherit'),
                      (v) => config({ [k]: v === 'inherit' ? null : v === 'true' }),
                    )}
                  </View>
                ))}
                {data.changes?.length ? (
                  <>
                    <SectionHeader title="Recent changes" />
                    {data.changes.map((v) => (
                      <View key={v.number} style={[styles.card, { gap: 0 }]}>
                        {label(changeTitle(v))}
                        {label(changeDetail(v), true)}
                        {v.canUndo ? action('Undo', () => void undo(v.number)) : null}
                      </View>
                    ))}
                  </>
                ) : null}
              </>
            ) : null}
            {tab === 7 ? (
              <>
                {button(picker === 'worker' ? 'Show coordinator' : 'Show worker', () =>
                  setPicker(picker === 'worker' ? '' : 'worker'),
                )}
                {previewText ? (
                  <View style={styles.card}>
                    <MarkdownBox key={picker} text={previewText} breaks={picker !== 'worker'} onChat maxHeight={readingHeight} />
                  </View>
                ) : null}
              </>
            ) : null}
          </>
        )}
      </>
    );
  }
  const edited = proposal || changes.length > 0;
  return (
    /* A page's own colour is see-through over the theme's picture, and nothing but white lies behind a window. */
    <Modal
      animationType="slide"
      presentationStyle="pageSheet"
      backdropColor={background}
      visible={open}
      onRequestClose={closePanel}
      onDismiss={onDismiss}
    >
      <SafeAreaProvider>
        {/* Android's windows are outside the app's own gesture root. */}
        <GestureHandlerRootView style={{ flex: 1 }}>
        <ControlPanelPage>
          <View style={[READABLE_COLUMN, { flexDirection: 'row', alignItems: 'center', padding: 12, gap: 8 }]}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close Control panel"
              onPress={closePanel}
              style={{ width: 44, height: 44, justifyContent: 'center', alignItems: 'center' }}
            >
              <Glyph name="chevron-left" size={24} color={P.foreground} />
            </Pressable>
            <View style={{ flex: 1 }}>
              <Text accessibilityRole="header" style={[styles.cardLabel, { fontSize: 18, fontWeight: '600' }]}>
                Control panel
              </Text>
              <Caption>{sessionId ? 'Running coordinator' : 'New coordinator'}</Caption>
            </View>
          </View>
          <ScrollView
            ref={scroll}
            keyboardShouldPersistTaps="handled"
            style={READABLE_COLUMN}
            contentContainerStyle={[styles.list, { paddingTop: 0 }]}
          >
            {!page && loadingVisible && !error ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8 }}>
                <ActivityIndicator size="small" color={P.muted} />
                {label('Loading Control panel…', true)}
              </View>
            ) : null}
            {busy && page ? label('Working…') : null}
            {error ? (
              <>
                {label(error)}
                {missingRevision
                  ? button('Try again', () => void refresh(page?.stamp, { clearErrorOnStart: true }))
                  : button(page ? 'Discard and reload' : 'Try again', () => void call('read'))}
              </>
            ) : null}
            {page && draft ? content(draft, page) : null}
          </ScrollView>
          {page && draft && (review || edited) ? (
            <View
              style={[READABLE_COLUMN, { flexDirection: 'row', justifyContent: 'flex-end', padding: 12, gap: 8 }]}
            >
              {review ? (
                <>
                  {button('Back', () => {
                    setReview(false);
                    setTryKind(null);
                    setPicker('');
                    setError('');
                  })}
                  {button(
                    sessionId ? 'Apply changes' : 'Use for launch',
                    () => void call(sessionId ? 'save' : 'validate'),
                    true,
                    'apply-changes',
                    Boolean(sessionId) && missingRevision,
                  )}
                </>
              ) : (
                <>
                  {button('Discard draft', () => {
                    setDraft(page.draft);
                    setProposal(false);
                    setPicker('');
                    setTryKind(null);
                    setError('');
                  })}
                  {!page.pending.id || proposal ? button('Review changes', () => setReview(true), true) : null}
                </>
              )}
            </View>
          ) : null}
        </ControlPanelPage>
        </GestureHandlerRootView>
      </SafeAreaProvider>
    </Modal>
  );
}
