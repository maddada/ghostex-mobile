/**
 * Native React Native bottom sheet for sharing a Live page or local port over a public tunnel.
 *
 * JS-only and OTA-safe: uses standard React Native controls, `SwitchRow`, `expo-clipboard`, and
 * React Native's built-in `Share` sheet. Matches the desktop Share link popover
 * (`apps/desktop/src/app/window/share_link_popover.rs`): opening it asks the computer to get its tunnel ready
 * (`prepare`, ignored by an older gxserver), and Create keeps it open until the link is there, already copied
 * (`createShareLink.ts`).
 */

import * as Clipboard from 'expo-clipboard';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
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
import type { MachineConnectionTarget } from '../machines/credentials';
import { useBroadcastMode } from '../settingsSync/broadcastMode';
import { useAppearance } from '../theme/useAppearance';
import { useHoldAutoReload } from '../updates/reloadRestore';
import {
  formatShareRemaining,
  sharingRpc,
  type ShareExpiry,
  type ShareItem,
  type SharingState,
} from './api';
import { KeepOnlineRow, onlineCopyNote, onlineNote, useCopyGoingOnline, useOnlineAccount } from './onlineCopy';
import { createShareLink, isMakingShareLink, shareLinkKey, watchShareLink } from './createShareLink';

export type ShareSheetTarget =
  | { kind: 'page'; pageId: string; title: string }
  | { kind: 'port'; port: number; title: string };

/** How long "Link copied" shows after a press on Copy, and after a new link was copied by itself. */
const COPIED_MS = 2000;
const NEW_LINK_COPIED_MS = 4000;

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
  if (!visible || target === null) return null;
  return <ShareLinkSheetBody machine={machine} target={target} onClose={onClose} />;
}

function ShareLinkSheetBody({
  machine,
  target,
  onClose,
}: {
  machine: MachineConnectionTarget | undefined;
  target: ShareSheetTarget;
  onClose: () => void;
}) {
  const appearance = useAppearance();
  const broadcastMode = useBroadcastMode();
  useHoldAutoReload(true, 'share-link');
  const safe = useModalSafeArea();
  const [state, setState] = useState<SharingState | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expiry, setExpiry] = useState<ShareExpiry>('24h');
  const [passcodeOn, setPasscodeOn] = useState(false);
  const [onlineOn, setOnlineOn] = useState(false);
  const [copied, setCopied] = useState<'link' | 'code' | null>(null);
  /** The computer's own defaults for a new link were taken over. */
  const initialized = useRef(false);
  /** Counts the reads of the sharing state, so one that a newer state overtook changes nothing. */
  const read = useRef(0);
  const linkKey =
    machine === undefined
      ? null
      : shareLinkKey(machine.id, target.kind === 'page' ? `page:${target.pageId}` : `port:${target.port}`);

  const reload = useCallback(async () => {
    if (!machine) return;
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
  }, [machine]);

  useEffect(() => {
    if (machine && linkKey !== null) {
      void reload();
    }
  }, [machine, linkKey, reload]);

  const showCopied = useCallback((which: 'link' | 'code', ms: number) => {
    setCopied(which);
    setTimeout(() => setCopied((prev) => (prev === which ? null : prev)), ms);
  }, []);

  // While the sheet is open it says itself how its link goes, also one it finds being made.
  useEffect(() => {
    if (linkKey === null) return undefined;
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
  }, [linkKey, reload, showCopied]);

  const activeShare: ShareItem | null = (() => {
    if (!state) return null;
    if (target.kind === 'page') {
      return state.shares.find((s) => s.kind === 'page' && s.pageId === target.pageId) ?? null;
    }
    return state.shares.find((s) => s.kind === 'port' && s.port === target.port) ?? null;
  })();

  const enabled = state?.config?.enabled ?? true;
  const account = useOnlineAccount(target.kind === 'page' ? machine : undefined);
  const keepsOnline = onlineOn && account?.available === true;
  useCopyGoingOnline(machine, activeShare?.online?.state === 'goingOnline', setState);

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

  const createShare = () => {
    if (!machine || linkKey === null || busy) return;
    const payload =
      target.kind === 'page'
        ? { op: 'createPage', pageId: target.pageId, expiry, requirePasscode: passcodeOn, online: keepsOnline }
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

  const copyValue = (which: 'link' | 'code', value: string) => {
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

  const rawTitleLabel = target.kind === 'page' ? target.title : `${target.title} (:${target.port})`;
  const titleLabel = useWasmMaskedText(rawTitleLabel);
  const shownError = useWasmMaskedText(error ?? '');

  const online = activeShare?.online;
  const goingOnline = online?.state === 'goingOnline';
  const copyNote = online === undefined ? null : onlineCopyNote(online);
  const leaving = state?.copiesLeaving;
  const privacyNote =
    target.kind === 'page'
      ? online !== undefined
        ? onlineNote(online)
        : 'Anyone with the link can view this Live page and answer its questions. Outside answers arrive in this chat labeled with their name.'
      : `Anyone with the link can reach localhost:${target.port} while Ghostex is open on this computer.`;

  const green = appearance.light ? '#168049' : '#34d399';
  const amber = appearance.light ? '#b45309' : '#fbbf24';
  const offline = activeShare?.offline === true;
  const statusColor = offline || goingOnline ? amber : green;
  const danger = appearance.light ? '#b91c1c' : '#f87171';
  const panelBg = appearance.light ? 'rgba(0,0,0,0.04)' : 'rgba(255,255,255,0.055)';
  const raisedBg = appearance.light ? 'rgba(0,0,0,0.06)' : 'rgba(255,255,255,0.08)';
  const hairline = appearance.light ? 'rgba(0,0,0,0.12)' : 'rgba(255,255,255,0.11)';
  const primaryBg = appearance.light ? '#5c5c5c' : '#e5e5e5';
  const primaryFg = appearance.light ? '#ffffff' : '#171717';

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <View style={[styles.backdrop, safe.frame]}>
        <SheetBackdrop onPress={onClose} hasCloseButton />
        <ScrollView
          contentContainerStyle={{ paddingHorizontal: 18, paddingTop: 18, gap: 12, paddingBottom: Math.max(20, safe.bottom + 12) }}
          style={[
            styles.sheet,
            {
              backgroundColor: appearance.card,
              borderColor: hairline,
            },
          ]}
        >
          <View style={styles.header}>
            <View style={styles.headerText}>
              <View style={styles.titleRow}>
                <Text style={[styles.title, { color: appearance.foreground }]}>
                  {activeShare ? 'Shared link' : 'Share link'}
                </Text>
                {activeShare ? (
                  <View style={[styles.livePill, { backgroundColor: `${statusColor}24` }]}>
                    <View style={[styles.liveDot, { backgroundColor: statusColor }]} />
                    <Text style={[styles.liveText, { color: statusColor }]}>
                      {offline ? 'Offline' : goingOnline ? 'Going online' : 'Live'}
                    </Text>
                  </View>
                ) : null}
              </View>
              <Text numberOfLines={1} style={[styles.subtitle, { color: appearance.muted }]}>
                {titleLabel}
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close"
              onPress={onClose}
              hitSlop={8}
              style={[styles.closeBtn, { backgroundColor: raisedBg }]}
            >
              <Text style={[styles.closeText, { color: appearance.muted }]}>✕</Text>
            </Pressable>
          </View>

          {error ? (
            <View style={[styles.errorBox, { borderColor: `${danger}55`, backgroundColor: `${danger}18` }]}>
              <Text style={[styles.errorText, { color: danger }]}>{shownError}</Text>
            </View>
          ) : null}

          {loading && !state ? (
            <View style={styles.loadingRow}>
              <ActivityIndicator size="small" color={appearance.muted} />
              <Text style={[styles.noteText, { color: appearance.muted }]}>Checking sharing status…</Text>
            </View>
          ) : !enabled && !activeShare ? (
            <View style={styles.section}>
              <NoticeCard
                icon="link"
                title="Sharing is off"
                detail="Turn it on to make public links to pages on this computer."
                action={{
                  label: busy ? 'Turning on…' : 'Turn on Sharing',
                  onPress: () => void enableSharing(),
                  busy,
                }}
              />
            </View>
          ) : activeShare ? (
            <View style={styles.section}>
              {offline && activeShare.offlineReason ? (
                <Text style={[styles.noteText, { color: amber }]}>{activeShare.offlineReason}</Text>
              ) : null}
              {copyNote !== null ? (
                <Text style={[styles.noteText, { color: copyNote.wrong ? amber : appearance.muted }]}>{copyNote.text}</Text>
              ) : null}
              <View style={[styles.noteBox, { backgroundColor: panelBg, borderColor: hairline }]}>
                <Text style={[styles.noteText, { color: appearance.muted }]}>{privacyNote}</Text>
              </View>

              <View style={styles.urlHeader}>
                <Text style={[styles.sectionLabel, { color: appearance.muted }]}>Public URL</Text>
                <Text style={[styles.sectionLabel, { color: appearance.muted }]}>
                  {formatShareRemaining(activeShare.expiresAtMs)}
                </Text>
              </View>
              <View style={[styles.urlBox, { backgroundColor: raisedBg, borderColor: hairline }]}>
                <Text
                  selectable={!broadcastMode}
                  numberOfLines={1}
                  style={[styles.urlText, { color: appearance.foreground }]}
                >
                  {broadcastMode ? `https://•••••.•••/${MASK_DOTS}` : activeShare.url}
                </Text>
              </View>

              {activeShare.passcode ? (
                <View style={[styles.codeRow, { backgroundColor: panelBg, borderColor: hairline }]}>
                  <View style={styles.codeLeft}>
                    <Text style={[styles.codeLabel, { color: appearance.muted }]}>Passcode</Text>
                    <Text selectable={!broadcastMode} style={[styles.codeValue, { color: appearance.foreground }]}>
                      {broadcastMode ? maskCode(activeShare.passcode) : activeShare.passcode}
                    </Text>
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => copyValue('code', activeShare.passcode!)}
                    style={[styles.smallBtn, { backgroundColor: raisedBg, borderColor: hairline }]}
                  >
                    <Text style={[styles.smallBtnText, { color: appearance.foreground }]}>
                      {copied === 'code' ? 'Copied' : 'Copy'}
                    </Text>
                  </Pressable>
                </View>
              ) : null}

              <View style={styles.actionRow}>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => copyValue('link', activeShare.url)}
                  style={({ pressed }) => [
                    styles.primaryBtn,
                    styles.flexBtn,
                    { backgroundColor: primaryBg, opacity: pressed ? 0.8 : 1 },
                  ]}
                >
                  <Text style={[styles.primaryBtnText, { color: primaryFg }]}>
                    {copied === 'link' ? 'Link copied' : 'Copy link'}
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => void shareSystem(activeShare.url, activeShare.passcode)}
                  style={({ pressed }) => [
                    styles.secondaryBtn,
                    { backgroundColor: raisedBg, borderColor: hairline, opacity: pressed ? 0.75 : 1 },
                  ]}
                >
                  <Text style={[styles.secondaryBtnText, { color: appearance.foreground }]}>Share…</Text>
                </Pressable>
              </View>

              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() => void stopShare(activeShare.shareId || activeShare.id || '')}
                style={({ pressed }) => [
                  styles.dangerBtn,
                  {
                    borderColor: `${danger}44`,
                    backgroundColor: `${danger}16`,
                    opacity: busy || pressed ? 0.75 : 1,
                  },
                ]}
              >
                <Text style={[styles.dangerBtnText, { color: danger }]}>
                  {busy ? 'Stopping…' : 'Stop sharing'}
                </Text>
              </Pressable>
            </View>
          ) : (
            <View style={styles.section}>
              <View style={[styles.noteBox, { backgroundColor: panelBg, borderColor: hairline }]}>
                <Text style={[styles.noteText, { color: appearance.muted }]}>{privacyNote}</Text>
              </View>

              <Text style={[styles.sectionLabel, { color: appearance.muted }]}>Link expires</Text>
              <View style={[styles.chipTrack, { backgroundColor: panelBg, borderColor: hairline }]}>
                {EXPIRY_OPTIONS.map((opt) => {
                  const selected = expiry === opt.value;
                  return (
                    <Pressable
                      key={opt.value}
                      accessibilityRole="radio"
                      accessibilityState={{ selected, disabled: busy }}
                      disabled={busy}
                      onPress={() => setExpiry(opt.value)}
                      style={[
                        styles.chip,
                        selected && { backgroundColor: raisedBg, borderColor: hairline, borderWidth: 1 },
                      ]}
                    >
                      <Text
                        style={[
                          styles.chipText,
                          {
                            color: selected ? appearance.foreground : appearance.muted,
                            fontWeight: selected ? '600' : '400',
                          },
                        ]}
                      >
                        {opt.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              {leaving !== undefined && leaving.count > 0 ? (
                <Text style={[styles.noteText, { color: leaving.problem ? amber : appearance.muted }]}>
                  {leaving.problem
                    ? `The copy you stopped is still online. Ghostex keeps trying to take it off. ${leaving.problem}`
                    : 'The copy you stopped is going offline. That can take ten minutes.'}
                </Text>
              ) : null}

              {account !== null ? (
                <KeepOnlineRow
                  account={account}
                  value={keepsOnline}
                  onValueChange={setOnlineOn}
                  disabled={busy}
                  style={[styles.switchRow, { backgroundColor: panelBg, borderColor: hairline }]}
                />
              ) : null}

              <SwitchRow
                label="Require passcode"
                value={passcodeOn}
                onValueChange={setPasscodeOn}
                disabled={busy}
                style={[styles.switchRow, { backgroundColor: panelBg, borderColor: hairline }]}
              >
                <View style={styles.switchCopy}>
                  <Text style={[styles.switchTitle, { color: appearance.foreground }]}>Require passcode</Text>
                  <Text style={[styles.switchSub, { color: appearance.muted }]}>
                    Ask visitors for a 6-digit code before opening.
                  </Text>
                </View>
                <Switch value={passcodeOn} onValueChange={setPasscodeOn} disabled={busy} />
              </SwitchRow>

              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={createShare}
                style={({ pressed }) => [
                  styles.primaryBtn,
                  { backgroundColor: primaryBg, opacity: busy || pressed ? 0.75 : 1 },
                ]}
              >
                {busy ? <ActivityIndicator size="small" color={primaryFg} /> : null}
                <Text style={[styles.primaryBtnText, { color: primaryFg }]}>
                  {busy ? 'Creating link…' : 'Create share link'}
                </Text>
              </Pressable>
            </View>
          )}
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
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  title: {
    fontSize: 17,
    fontWeight: '600',
  },
  subtitle: {
    fontSize: 13,
  },
  livePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  liveDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  liveText: {
    fontSize: 11.5,
    fontWeight: '600',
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
  noteBox: {
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
  },
  noteText: {
    fontSize: 13,
    lineHeight: 18,
  },
  errorBox: {
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
  },
  errorText: {
    fontSize: 13,
    lineHeight: 18,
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
  switchCopy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  switchTitle: {
    fontSize: 14,
    fontWeight: '500',
  },
  switchSub: {
    fontSize: 12,
    lineHeight: 16,
  },
  urlHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  urlBox: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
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
  smallBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
  },
  smallBtnText: {
    fontSize: 12.5,
    fontWeight: '500',
  },
  actionRow: {
    flexDirection: 'row',
    gap: 8,
  },
  flexBtn: {
    flex: 1,
  },
  primaryBtn: {
    height: 42,
    borderRadius: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 16,
  },
  primaryBtnText: {
    fontSize: 14,
    fontWeight: '600',
  },
  secondaryBtn: {
    height: 42,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  secondaryBtnText: {
    fontSize: 14,
    fontWeight: '500',
  },
  dangerBtn: {
    height: 40,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dangerBtnText: {
    fontSize: 14,
    fontWeight: '600',
  },
});
