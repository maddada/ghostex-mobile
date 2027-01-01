/**
 * The Share sheet: every way to share a Live page, or a local port, in one place. JS-only and OTA-safe. Matches the
 * desktop's Share window (`apps/desktop/src/app/window/share_link_popover/view.rs`, with the user's decision): opening
 * it asks the computer to get its tunnel ready (`prepare`, ignored by an older gxserver), and Create keeps it open until
 * the link is there, already copied (`createShareLink.ts`). The phone makes no PDF, so that way is missing here.
 */

import * as Clipboard from 'expo-clipboard';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  Share,
  StyleSheet,
  Switch,
  Text,
  ScrollView,
  View,
} from 'react-native';
import Modal from '../components/common/AppModal';
import { useModalSafeArea } from '../components/common/modalSafeArea';

import { MASK_DOTS, maskCode } from '../broadcast/mask';
import { useWasmMaskedText } from '../broadcast/wasmMask';
import { NoticeCard } from '../components/common/NoticeCard';
import { SwitchRow } from '../components/common/SwitchRow';
import SheetBackdrop from '../components/common/SheetBackdrop';
import { pageLink } from '../chat/native/referenceLabel';
import { SharePageCopy } from '../copy';
import type { MachineConnectionTarget } from '../machines/credentials';
import { useBroadcastMode } from '../settingsSync/broadcastMode';
import { useAppearance } from '../theme/useAppearance';
import { useHoldAutoReload } from '../updates/reloadRestore';
import {
  formatShareRemaining,
  sharingRpc,
  useShareLinksSupported,
  type ShareExpiry,
  type ShareItem,
  type SharingState,
} from './api';
import { useClaudePage } from './claudePage';
import { createShareLink, isMakingShareLink, shareLinkKey, watchShareLink } from './createShareLink';
import { onlineCopyNote, useCopyGoingOnline, useOnlineAccount } from './onlineCopy';
import { exportPage, importAnswers } from './pageFiles';
import { canSendToClaude, sendPageToClaude } from './sendToClaude';
import {
  ClaudeBody,
  PlaceCards,
  SheetBox,
  SheetButton,
  SheetNote,
  useSheetColors,
  WithoutLink,
  type Place,
} from './shareSheetParts';

export type ShareSheetTarget =
  | { kind: 'page'; pageId: string; title: string }
  | { kind: 'port'; port: number; title: string };

/** How long "Link copied" shows after a press on Copy, and after a new link was copied by itself. */
const COPIED_MS = 2000;
const NEW_LINK_COPIED_MS = 4000;
/** A file picker or share sheet can't open over a closing sheet on an iPhone. */
const SHEET_GONE_MS = 450;

const EXPIRY_OPTIONS: ReadonlyArray<{ value: ShareExpiry; label: string }> = [
  { value: '1h', label: '1h' },
  { value: '24h', label: '24h' },
  { value: '7d', label: '7d' },
  { value: 'untilStopped', label: 'Until stopped' },
];

export function ShareLinkSheet({
  visible,
  machine,
  target,
  onClose,
}: {
  visible: boolean;
  machine: MachineConnectionTarget | undefined;
  target: ShareSheetTarget | null;
  onClose: () => void;
}) {
  const appearance = useAppearance();
  const broadcastMode = useBroadcastMode();
  useHoldAutoReload(visible && target !== null, 'share-link');
  const safe = useModalSafeArea();
  const [state, setState] = useState<SharingState | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expiry, setExpiry] = useState<ShareExpiry>('24h');
  const [passcodeOn, setPasscodeOn] = useState(false);
  const [pickedPlace, setPickedPlace] = useState<Place | null>(null);
  const [copied, setCopied] = useState<'link' | 'code' | 'reference' | null>(null);
  /** The computer's own defaults for a new link were taken over. */
  const initialized = useRef(false);
  /** Counts the reads of the sharing state, so one that a newer state overtook changes nothing. */
  const read = useRef(0);
  const linkKey =
    machine === undefined || target === null
      ? null
      : shareLinkKey(machine.id, target.kind === 'page' ? `page:${target.pageId}` : `port:${target.port}`);

  const supportsLinks = useShareLinksSupported(machine);
  const reload = useCallback(async () => {
    if (!machine || !supportsLinks) return;
    read.current += 1;
    const mine = read.current;
    setLoading(true);
    setError(null);
    const answer = await sharingRpc<SharingState>(machine, { op: 'read', prepare: true });
    if (read.current !== mine) return;
    setLoading(false);
    if (answer.error !== null) {
      setError(answer.error);
      return;
    }
    setState(answer.result);
    if (!initialized.current && answer.result.config) {
      setExpiry(answer.result.config.defaultExpiry ?? '24h');
      setPasscodeOn(answer.result.config.defaultPasscode === true);
      initialized.current = true;
    }
  }, [machine, supportsLinks]);

  useEffect(() => {
    if (visible && machine && linkKey !== null) {
      void reload();
    } else if (!visible) {
      setError(null);
      setCopied(null);
      setPickedPlace(null);
    }
  }, [visible, machine, linkKey, reload]);

  const showCopied = useCallback((which: 'link' | 'code' | 'reference', ms: number) => {
    setCopied(which);
    setTimeout(() => setCopied((prev) => (prev === which ? null : prev)), ms);
  }, []);

  // While the sheet is open it says itself how its link goes, also one it finds being made.
  useEffect(() => {
    if (!visible || linkKey === null) return undefined;
    setBusy(isMakingShareLink(linkKey));
    return watchShareLink(linkKey, (outcome) => {
      setBusy(false);
      setError(outcome.error);
      if (outcome.error !== null) return;
      if (outcome.status !== undefined) {
        read.current += 1;
        setLoading(false);
        setState(outcome.status);
      } else {
        void reload();
      }
      if (outcome.copied) showCopied('link', NEW_LINK_COPIED_MS);
    });
  }, [visible, linkKey, reload, showCopied]);

  const activeShare: ShareItem | null = (() => {
    if (!state || !target) return null;
    if (target.kind === 'page') {
      return state.shares.find((s) => s.kind === 'page' && s.pageId === target.pageId) ?? null;
    }
    return state.shares.find((s) => s.kind === 'port' && s.port === target.port) ?? null;
  })();

  const enabled = state?.config?.enabled ?? true;
  const pageId = target?.kind === 'page' ? target.pageId : null;
  const account = useOnlineAccount(visible && supportsLinks && pageId !== null ? machine : undefined);
  const { claude, error: claudeError, ask: askClaude } = useClaudePage(
    visible && supportsLinks ? machine : undefined,
    pageId,
    target?.title ?? '',
  );
  const inChat = canSendToClaude(machine);
  const places: Place[] = ['computer'];
  if (pageId !== null && account !== null) places.push('github');
  if (pageId !== null && (claude !== 'old' || inChat)) places.push('claude');
  const activePlace: Place | null = activeShare === null ? null : activeShare.online === undefined ? 'computer' : 'github';
  const linked: Place[] = activePlace === null ? [] : [activePlace];
  if (claude !== null && claude !== 'old' && claude.copy) linked.push('claude');
  const last = places.find((one) => one === state?.config?.place);
  const place: Place =
    pageId === null
      ? 'computer'
      : (pickedPlace ?? (last !== undefined && linked.includes(last) ? last : (linked[0] ?? last ?? 'computer')));
  const shownShare = activePlace === place ? activeShare : null;
  useCopyGoingOnline(visible ? machine : undefined, activeShare?.online?.state === 'goingOnline', setState);

  const enableSharing = async () => {
    if (!machine || busy) return;
    setBusy(true);
    setError(null);
    const answer = await sharingRpc<SharingState>(machine, { op: 'setConfig', patch: { enabled: true } });
    setBusy(false);
    if (answer.error !== null) {
      setError(answer.error);
      return;
    }
    setState(answer.result);
  };

  /** Remembers the place for the next page; an older computer doesn't know it and says nothing. */
  const keepPlace = () => {
    if (machine && pageId !== null) void sharingRpc(machine, { op: 'setConfig', patch: { place } });
  };

  const createShare = () => {
    if (!machine || !target || linkKey === null || busy) return;
    keepPlace();
    const payload =
      target.kind === 'page'
        ? { op: 'createPage', pageId: target.pageId, expiry, requirePasscode: passcodeOn, online: place === 'github' }
        : { op: 'createPort', port: target.port, title: target.title, expiry, requirePasscode: passcodeOn };
    const subject = target.kind === 'page' || target.title.trim().length > 0 ? target.title : `Port ${target.port}`;
    setBusy(true);
    setError(null);
    createShareLink({ machine, key: linkKey, subject, payload });
  };

  const stopShare = async (shareId: string) => {
    if (!machine || busy) return;
    setBusy(true);
    setError(null);
    const answer = await sharingRpc<SharingState>(machine, { op: 'stop', shareId });
    setBusy(false);
    if (answer.error !== null) {
      setError(answer.error);
      return;
    }
    setState(answer.result);
  };

  const copyValue = (which: 'link' | 'code' | 'reference', value: string) => {
    void Clipboard.setStringAsync(value);
    showCopied(which, COPIED_MS);
  };

  const shareSystem = async (url: string, passcode?: string) => {
    const message = passcode ? `${url}\nPasscode: ${passcode}` : url;
    try {
      await Share.share({ message, url });
    } catch {
      // User dismissed share sheet.
    }
  };

  /** Closes the sheet, then runs what opens something of its own. */
  const leaveTo = (run: () => void) => {
    onClose();
    if (Platform.OS === 'ios') setTimeout(run, SHEET_GONE_MS);
    else run();
  };

  const rawTitleLabel =
    target !== null ? (target.kind === 'page' ? target.title : `${target.title} (:${target.port})`) : '';
  const titleLabel = useWasmMaskedText(rawTitleLabel);
  const shownError = useWasmMaskedText(error ?? claudeError ?? '');
  const c = useSheetColors();
  if (!visible || !target) return null;

  const linkParts = (url: string, who: string, share: ShareItem | null) => {
    const working = share === null || (share.offline !== true && share.online?.state !== 'goingOnline');
    return (
      <>
        <View style={styles.urlHeader}>
          <View style={[styles.liveDot, { backgroundColor: working ? c.green : c.amber }]} />
          <Text style={[styles.who, { color: c.text }]}>{who}</Text>
          {share === null ? null : (
            <Text style={[styles.sectionLabel, { color: c.muted }]}>{formatShareRemaining(share.expiresAtMs)}</Text>
          )}
        </View>
        <View style={[styles.urlBox, { backgroundColor: c.raised }]}>
          <Text selectable={!broadcastMode} numberOfLines={1} style={[styles.urlText, { color: c.text }]}>
            {broadcastMode ? `https://•••••.•••/${MASK_DOTS}` : url}
          </Text>
        </View>
        {share?.passcode ? (
          <View style={[styles.codeRow, { backgroundColor: c.panel, borderColor: c.hairline }]}>
            <View style={styles.codeLeft}>
              <Text style={[styles.codeLabel, { color: c.muted }]}>Passcode</Text>
              <Text selectable={!broadcastMode} style={[styles.codeValue, { color: c.text }]}>
                {broadcastMode ? maskCode(share.passcode) : share.passcode}
              </Text>
            </View>
            <SheetButton
              label={copied === 'code' ? SharePageCopy.copied : 'Copy'}
              onPress={() => copyValue('code', share.passcode!)}
            />
          </View>
        ) : null}
        <View style={styles.actionRow}>
          <SheetButton
            grow
            tone="primary"
            label={copied === 'link' ? SharePageCopy.linkCopied : SharePageCopy.copyLink}
            onPress={() => copyValue('link', url)}
          />
          <SheetButton label="Send…" onPress={() => void shareSystem(url, share?.passcode)} />
        </View>
      </>
    );
  };

  const activeBody = (share: ShareItem) => {
    const note = share.online === undefined ? null : onlineCopyNote(share.online);
    return (
      <>
        {linkParts(share.url, SharePageCopy.anyone, share)}
        {share.offline === true && share.offlineReason ? <SheetNote tone="amber" text={share.offlineReason} /> : null}
        {note === null ? null : <SheetNote tone={note.wrong ? 'amber' : 'muted'} text={note.text} />}
        {share.online === undefined ? null : <SheetNote text={SharePageCopy.stopping} />}
        <SheetButton
          tone="danger"
          busy={busy}
          label={busy ? 'Stopping…' : 'Stop sharing'}
          onPress={() => void stopShare(share.shareId || share.id || '')}
        />
      </>
    );
  };

  const leaving = state?.copiesLeaving;
  const newBody = () => (
    <>
      <SheetNote
        text={
          target.kind === 'page'
            ? SharePageCopy.fact[place]
            : `Anyone with the link can reach localhost:${target.port} while Ghostex is open on this computer.`
        }
      />
      {place === 'github' && account?.available === true && account.first ? (
        <SheetNote text={SharePageCopy.firstOnGithub} />
      ) : null}
      {leaving !== undefined && leaving.count > 0 ? (
        <SheetNote
          tone={leaving.problem ? 'amber' : 'muted'}
          text={
            leaving.problem
              ? `The copy you stopped is still online. Ghostex keeps trying to take it off. ${leaving.problem}`
              : 'The copy you stopped is going offline. That can take ten minutes.'
          }
        />
      ) : null}
      <Text style={[styles.sectionLabel, { color: c.muted }]}>Link expires</Text>
      <View style={[styles.chipTrack, { backgroundColor: c.panel, borderColor: c.hairline }]}>
        {EXPIRY_OPTIONS.map((opt) => {
          const selected = expiry === opt.value;
          return (
            <Pressable
              key={opt.value}
              accessibilityRole="radio"
              accessibilityState={{ selected, disabled: busy }}
              disabled={busy}
              onPress={() => setExpiry(opt.value)}
              style={[styles.chip, selected && { backgroundColor: c.raised }]}
            >
              <Text
                style={[styles.chipText, { color: selected ? c.text : c.muted, fontWeight: selected ? '600' : '400' }]}
              >
                {opt.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <SwitchRow
        label="Require passcode"
        value={passcodeOn}
        onValueChange={setPasscodeOn}
        disabled={busy}
        style={[styles.switchRow, { backgroundColor: c.panel, borderColor: c.hairline }]}
      >
        <Text style={[styles.switchTitle, { color: c.text }]}>Require passcode</Text>
        <Switch value={passcodeOn} onValueChange={setPasscodeOn} disabled={busy} />
      </SwitchRow>
      {activePlace !== null ? (
        <SheetNote text={activePlace === 'github' ? SharePageCopy.replacesGithub : SharePageCopy.replacesComputer} />
      ) : null}
      <SheetButton tone="primary" busy={busy} label={busy ? 'Creating link…' : SharePageCopy.create} onPress={createShare} />
    </>
  );

  const openChat = () =>
    leaveTo(() => {
      if (machine !== undefined && pageId !== null) void sendPageToClaude(machine, pageId, target.title);
    });
  const asking = (
    <View style={styles.loadingRow}>
      <ActivityIndicator size="small" color={c.muted} />
      <SheetNote text="Checking sharing status…" />
    </View>
  );
  const claudeBody = () => {
    if (claude === null) return asking;
    if (claude === 'old') {
      return (
        <>
          <SheetNote text={SharePageCopy.inChatOnly} />
          <SheetButton tone="primary" label={SharePageCopy.asChat} onPress={openChat} />
        </>
      );
    }
    return (
      <ClaudeBody
        page={claude}
        copied={copied === 'link'}
        link={(url, who) => linkParts(url, who, null)}
        onCreate={(accountId, anyway) => {
          keepPlace();
          askClaude('claudeCreate', { accountId, anyway });
        }}
        onCancel={() => askClaude('claudeCancel')}
        onLook={() => askClaude('claudeLook')}
        onCopy={(url) => copyValue('link', url)}
        {...(inChat
          ? {
              onChat: () => {
                askClaude('claudeCancel');
                openChat();
              },
            }
          : {})}
      />
    );
  };
  const body = () => {
    if (place === 'claude') return claudeBody();
    if (loading && !state) return asking;
    if (shownShare !== null) return activeBody(shownShare);
    if (!enabled) {
      return (
        <NoticeCard
          icon="link"
          title="Sharing is off"
          detail="Turn it on to make public links from this computer."
          action={{ label: busy ? 'Turning on…' : 'Turn on Sharing', onPress: () => void enableSharing(), busy }}
        />
      );
    }
    if (place === 'github' && account?.available === false) {
      return (
        <>
          <SheetNote text={SharePageCopy.fact.github} />
          <SheetBox text={account.reason ?? 'Needs GitHub on your computer.'} />
        </>
      );
    }
    return newBody();
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={[styles.backdrop, safe.frame]}>
        <SheetBackdrop onPress={onClose} hasCloseButton />
        <ScrollView
          contentContainerStyle={{ paddingHorizontal: 18, paddingTop: 18, gap: 14, paddingBottom: Math.max(20, safe.bottom + 12) }}
          style={[styles.sheet, { backgroundColor: appearance.card, borderColor: c.hairline }]}
        >
          <View style={styles.header}>
            <View style={styles.headerText}>
              <Text style={[styles.title, { color: c.text }]}>{SharePageCopy.title}</Text>
              <Text numberOfLines={1} style={[styles.subtitle, { color: c.muted }]}>
                {titleLabel}
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close"
              onPress={onClose}
              hitSlop={8}
              style={[styles.closeBtn, { backgroundColor: c.raised }]}
            >
              <Text style={[styles.closeText, { color: c.muted }]}>✕</Text>
            </Pressable>
          </View>
          {shownError.length > 0 ? <SheetBox wrong text={shownError} /> : null}
          {supportsLinks && pageId !== null ? (
            <PlaceCards
              places={places}
              picked={place}
              linked={linked}
              onPick={(next) => {
                setPickedPlace(next);
                setError(null);
              }}
            />
          ) : null}
          {supportsLinks ? <View style={styles.section}>{body()}</View> : null}
          {pageId !== null && machine !== undefined ? (
            <WithoutLink
              copied={copied === 'reference'}
              onWebPage={() => leaveTo(() => void exportPage(machine.id, pageId))}
              onReference={() => copyValue('reference', pageLink(target.title, pageId))}
              onImport={() => leaveTo(() => void importAnswers(machine.id))}
            />
          ) : null}
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.48)',
    justifyContent: 'flex-end',
  },
  sheet: {
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    borderTopWidth: 1,
    flexGrow: 0,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  headerText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  title: {
    fontSize: 17,
    fontWeight: '600',
  },
  subtitle: {
    fontSize: 13,
  },
  liveDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  closeBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeText: {
    fontSize: 14,
    fontWeight: '600',
  },
  section: {
    gap: 12,
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 14,
  },
  sectionLabel: {
    fontSize: 12.5,
    fontWeight: '500',
  },
  chipTrack: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    padding: 3,
    borderRadius: 10,
    borderWidth: 1,
    gap: 4,
  },
  // As wide as its words, and an equal share of the room left over.
  chip: {
    flexGrow: 1,
    minHeight: 34,
    borderRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  chipText: {
    fontSize: 12.5,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
  },
  switchTitle: {
    flex: 1,
    fontSize: 14,
    fontWeight: '500',
  },
  urlHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  who: {
    flex: 1,
    fontSize: 14,
  },
  urlBox: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 10,
  },
  urlText: {
    fontSize: 13,
    fontFamily: 'Courier',
  },
  codeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
  },
  codeLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  codeLabel: {
    fontSize: 13,
  },
  codeValue: {
    fontSize: 16,
    fontWeight: '600',
    fontFamily: 'Courier',
    letterSpacing: 1.5,
  },
  actionRow: {
    flexDirection: 'row',
    gap: 8,
  },
});
