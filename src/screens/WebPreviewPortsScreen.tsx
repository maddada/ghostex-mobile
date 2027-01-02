/**
 * Web preview step 1: the web pages that run on the computer, or an address.
 *
 * One field does both: what is typed looks through the list, and Open goes there when it is an address. It never
 * depends on the computer answering ("my app runs on 3000"), while the list below it is discovery for everything
 * else, read from `ghostex ports --json --web`. A failed listing therefore reports itself and leaves the field
 * working, rather than blocking the screen.
 *
 * Nothing that comes late moves what stands there already: what is going on is said in one line that is always there,
 * the list shows what it showed last while the computer is asked again, and Shared now comes after it.
 *
 * The same start (`WebPreviewPortsView`) opens a browser pane on the iPhone Duo (`src/panes/BrowserPane.tsx`), where
 * the page then opens in the pane instead of a screen of its own. There the whole start (its address field, buttons
 * and port rows) keeps off a book fold.
 */

import { useAppearance } from '../theme/useAppearance';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { ActivityIndicator, Platform, Pressable, RefreshControl, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { PortSections, PortSectionsPlaceholder } from './web-preview/PortSections';
import { SharedNow } from './web-preview/SharedNow';
import { CountBadge } from '../components/common/CountBadge';
import { NoticeCard } from '../components/common/NoticeCard';
import KeyboardAwareScrollView from '../components/common/keyboard/KeyboardAwareScrollView';
import { NO_BAR_INSETS } from '../components/common/verticalBar/layout';
import { useScrollToBarEdges } from '../components/common/verticalBar/VerticalBarArea';
import { WebPreviewCopy } from '../copy';
import { machineDisplayLabel, useMachinesStore } from '../machines/store';
import type { RootStackParamList } from '../navigation/types';
import type { PaneBarInset } from '../panes/geometry';

import { groupPorts } from '../webPreview/portSections';
import { fetchRemotePorts, type RemoteListeningPort } from '../webPreview/ports';
import { useWebPreviewStore } from '../webPreview/store';
import { looksLikeAddress, parseAddressInput } from '../webPreview/urls';
import { webPreviewTargetForUrl } from '../webPreview/routing';
import { refreshMachineShares, useMachineShares, useShareLinksSupported } from '../sharing/api';
import { ShareLinkSheet, type ShareSheetTarget } from '../sharing/ShareLinkSheet';
import { useWebPreviewStyles } from './web-preview/styles';
import { Masked } from '../broadcast/Masked';

type Props = NativeStackScreenProps<RootStackParamList, 'WebPreviewPorts'>;

type ListingState =
  { kind: 'loading' } | { kind: 'loaded'; ports: RemoteListeningPort[] } | { kind: 'failed'; message: string };

/** What the line under "Web pages" says beside the list that is there. */
type ListingNote = 'now' | 'looking' | 'checkingAgain' | 'unread' | 'fromBefore';

const NOTES: Record<ListingNote, (computer: string) => string> = {
  now: (computer) => WebPreviewCopy.pagesNow(computer),
  looking: (computer) => WebPreviewCopy.pagesLooking(computer),
  checkingAgain: () => WebPreviewCopy.pagesCheckingAgain,
  unread: () => WebPreviewCopy.pagesUnread,
  fromBefore: (computer) => WebPreviewCopy.pagesFromBefore(computer),
};

/** Each computer's last whole list, which shows at once when the screen opens again, while it is read anew. */
const lastLists = new Map<string, RemoteListeningPort[]>();

/**
 * CDXC:Browser 2026-09-12 DECISION:
 * User: allow typing an address immediately on the mobile browser list and editing it while browsing.
 */
export default function WebPreviewPortsScreen({ navigation, route }: Props) {
  const open = useCallback(
    (page: RootStackParamList['WebPreview']) => navigation.navigate('WebPreview', page),
    [navigation],
  );
  return <WebPreviewPortsView machineId={route.params.machineId} inPane={false} onOpen={open} />;
}

export type WebPreviewPortsViewProps = {
  machineId: string;
  /** In a browser pane: no home indicator edge, no side bar to keep clear of. */
  inPane: boolean;
  /** In a browser pane: how far the start stays off the body's edges to keep off a book fold. */
  controlInset?: PaneBarInset;
  /** A port or an address was chosen: the page to open. */
  onOpen: (page: RootStackParamList['WebPreview']) => void;
};

/** The screen keeps its content above the home indicator; a pane's body has no such edge, but may have a fold. */
function Frame({
  inPane,
  controlInset,
  children,
}: {
  inPane: boolean;
  controlInset: PaneBarInset | undefined;
  children: ReactNode;
}) {
  const styles = useWebPreviewStyles();
  return inPane ? (
    <View
      style={[
        styles.screen,
        controlInset !== undefined && { paddingLeft: controlInset.left, paddingRight: controlInset.right },
      ]}
    >
      {children}
    </View>
  ) : (
    <SafeAreaView style={styles.screen} edges={['bottom']}>
      {children}
    </SafeAreaView>
  );
}

export function WebPreviewPortsView({ machineId, inPane, controlInset, onOpen }: WebPreviewPortsViewProps) {
  const appearance = useAppearance();
  const styles = useWebPreviewStyles();
  const machine = useMachinesStore((state) => state.machines.find((candidate) => candidate.id === machineId));
  const hydrateWebPreview = useWebPreviewStore((state) => state.hydrate);
  // The port opened here last, which the list puts first. Kept as the screen opened, so that coming back from a page
  // finds the rows in their places.
  const [lastOpened, setLastOpened] = useState(() => useWebPreviewStore.getState().lastPortByMachine[machineId]);

  const [text, setText] = useState('');
  const [addressInvalid, setAddressInvalid] = useState(false);
  const [listing, setListing] = useState<ListingState>(() => {
    const ports = lastLists.get(machineId);
    return ports === undefined ? { kind: 'loading' } : { kind: 'loaded', ports };
  });
  const [note, setNote] = useState<ListingNote>('looking');
  const [pulled, setPulled] = useState(false);
  const [shareTarget, setShareTarget] = useState<ShareSheetTarget | null>(null);
  const canShare = useShareLinksSupported(machine);
  const { ports: sharedPorts, shares } = useMachineShares(machineId);
  const listingRequestRef = useRef(0);

  /*
   * The machine record is rebuilt on every inventory poll, so reading it through
   * a ref keeps the listing from re-running every few seconds. Only the machine
   * id decides which machine is listed, and that is fixed for this screen.
   */
  const machineRef = useRef(machine);
  machineRef.current = machine;

  const loadPorts = useCallback(async (): Promise<void> => {
    const request = ++listingRequestRef.current;
    const isCurrent = () => listingRequestRef.current === request;
    const target = machineRef.current;
    if (target === undefined) {
      setListing({ kind: 'failed', message: WebPreviewCopy.machineMissing });
      return;
    }
    const before = lastLists.get(target.id);
    setNote(before === undefined ? 'looking' : 'checkingAgain');
    if (before === undefined) setListing({ kind: 'loading' });
    let unread: RemoteListeningPort[] | null = null;
    try {
      if (before === undefined) {
        // Without the pages' titles this is quick, and says at once when nothing runs or the computer doesn't answer.
        unread = await fetchRemotePorts(target);
        if (!isCurrent()) return;
      }
      const ports = unread?.length === 0 ? unread : await fetchRemotePorts(target, true);
      if (!isCurrent()) return;
      lastLists.set(target.id, ports);
      setListing({ kind: 'loaded', ports });
      setNote('now');
    } catch (error) {
      if (!isCurrent()) return;
      setNote(before !== undefined ? 'fromBefore' : 'unread');
      if (unread !== null) setListing({ kind: 'loaded', ports: unread });
      else if (before === undefined)
        setListing({ kind: 'failed', message: error instanceof Error ? error.message : String(error) });
    } finally {
      if (isCurrent()) setPulled(false);
    }
  }, []);

  useEffect(() => {
    void loadPorts();
    return () => {
      listingRequestRef.current += 1;
    };
  }, [loadPorts]);

  // What the computer shares, for Shared now and the ports' Shared pills.
  const loadShares = useCallback(() => {
    if (machineRef.current !== undefined) void refreshMachineShares(machineRef.current);
  }, []);
  useEffect(() => {
    if (canShare) loadShares();
  }, [canShare, loadShares]);

  useEffect(() => {
    void hydrateWebPreview().then(() =>
      setLastOpened((port) => port ?? useWebPreviewStore.getState().lastPortByMachine[machineId]),
    );
  }, [hydrateWebPreview, machineId]);

  const openPort = useCallback(
    (entry: RemoteListeningPort): void => {
      onOpen({ machineId, remotePort: entry.port, scheme: entry.web?.scheme ?? 'http' });
    },
    [machineId, onOpen],
  );

  const searching = text.trim().length > 0;
  const addressUrl = looksLikeAddress(text) ? parseAddressInput(text) : null;
  const rows = useMemo(
    () =>
      groupPorts(listing.kind === 'loaded' ? listing.ports : [], text, {
        lastOpened,
        unknownProgram: WebPreviewCopy.unknownProgram,
      }),
    [lastOpened, listing, text],
  );

  const submit = (): void => {
    if (addressUrl === null) {
      // A word that found something was a search, and its rows are there to tap.
      setAddressInvalid(searching && rows.pages.length + rows.other.length === 0);
      return;
    }
    const target = webPreviewTargetForUrl(addressUrl);
    onOpen(target === null ? { machineId, url: addressUrl } : { machineId, ...target });
  };

  // The list reaches under the iPhone Duo's side bar, its content keeps clear of it.
  const pickerEdges = useScrollToBarEdges(styles.pickerContent, inPane ? NO_BAR_INSETS : null);

  // A machine deleted while this screen was open has nothing left to preview.
  if (machine === undefined) {
    return (
      <Frame inPane={inPane} controlInset={controlInset}>
        <View style={styles.stateSurface}>
          <Text style={styles.stateBody}>{WebPreviewCopy.machineMissing}</Text>
        </View>
      </Frame>
    );
  }

  const machineName = machineDisplayLabel(machine);
  const reading = note === 'looking' || note === 'checkingAgain';
  return (
    <Frame inPane={inPane} controlInset={controlInset}>
      <KeyboardAwareScrollView
        style={pickerEdges.scroll}
        contentContainerStyle={[styles.pickerContent, pickerEdges.content]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        refreshControl={
          <RefreshControl
            refreshing={pulled}
            onRefresh={() => {
              setPulled(true);
              void loadPorts();
              loadShares();
            }}
            tintColor={appearance.muted}
            colors={[appearance.accent]}
            progressBackgroundColor={appearance.card}
          />
        }
      >
        <View style={styles.portEntryRow}>
          <TextInput
            keyboardAppearance={appearance.light ? 'light' : 'dark'}
            style={styles.portInput}
            value={text}
            onChangeText={(value) => {
              setText(value);
              setAddressInvalid(false);
            }}
            onSubmitEditing={submit}
            placeholder={WebPreviewCopy.findPlaceholder}
            placeholderTextColor={appearance.muted}
            // The iPhone's address keyboard has no space bar, which a search needs.
            keyboardType={Platform.OS === 'ios' ? 'web-search' : 'default'}
            selectTextOnFocus
            autoCapitalize="none"
            autoCorrect={false}
            spellCheck={false}
            returnKeyType="go"
            submitBehavior="blurAndSubmit"
            clearButtonMode="while-editing"
            accessibilityLabel={WebPreviewCopy.findLabel}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: addressUrl === null }}
            disabled={addressUrl === null}
            onPress={submit}
            style={[styles.openButton, addressUrl === null && styles.openButtonDisabled]}
          >
            <Text style={styles.openButtonLabel}>{WebPreviewCopy.openButton}</Text>
          </Pressable>
        </View>
        {/* What is wrong with an address stands in the hint's own room. */}
        <View>
          <Text
            style={[styles.hint, addressInvalid && styles.hintUnderError]}
            accessibilityElementsHidden={addressInvalid}
            importantForAccessibility={addressInvalid ? 'no' : 'auto'}
          >
            <Masked text={WebPreviewCopy.findHint(machineName)} />
          </Text>
          {addressInvalid ? (
            <Text accessibilityRole="alert" style={[styles.hint, styles.hintError]}>
              {WebPreviewCopy.invalidAddress}
            </Text>
          ) : null}
        </View>

        <View style={styles.pagesHeader}>
          <View style={styles.pagesHeaderWords}>
            <View style={styles.pagesTitleRow}>
              <Text accessibilityRole="header" style={styles.portSectionTitle}>
                {WebPreviewCopy.pagesSection}
              </Text>
              {rows.pages.length > 0 ? <CountBadge count={rows.pages.length} /> : null}
            </View>
            <Text style={styles.pagesNote} numberOfLines={1} accessibilityLiveRegion="polite">
              {listing.kind === 'failed' ? ' ' : <Masked text={NOTES[note](machineName)} />}
            </Text>
          </View>
          {/* A failed list has its own Try again. */}
          {listing.kind === 'failed' ? null : (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: reading, busy: reading }}
              disabled={reading}
              hitSlop={6}
              onPress={() => void loadPorts()}
              style={({ pressed }) => [styles.pillButton, pressed && styles.pillButtonPressed]}
            >
              <Text style={[styles.pillButtonLabel, reading && styles.pillButtonLabelBusy]}>
                {WebPreviewCopy.refreshButton}
              </Text>
              {reading ? (
                <View style={styles.pillButtonSpinner}>
                  <ActivityIndicator size="small" color={appearance.muted} />
                </View>
              ) : null}
            </Pressable>
          )}
        </View>

        {listing.kind === 'loading' ? <PortSectionsPlaceholder /> : null}
        {listing.kind === 'failed' ? (
          <NoticeCard
            tone="error"
            title={WebPreviewCopy.listeningFailedTitle}
            detail={`${listing.message} ${WebPreviewCopy.listeningFailedHint}`}
            action={{ label: WebPreviewCopy.tryAgain, onPress: () => void loadPorts() }}
          />
        ) : null}
        {listing.kind === 'loaded' ? (
          <PortSections
            pages={rows.pages}
            other={rows.other}
            searching={searching}
            opensAddress={addressUrl !== null}
            pagesKnown={note !== 'unread'}
            onOpen={openPort}
            canShare={canShare}
            sharedPorts={sharedPorts}
            onShare={(entry, title) => {
              void refreshMachineShares(machine);
              setShareTarget({ kind: 'port', port: entry.port, title });
            }}
          />
        ) : null}

        {canShare && shares.length > 0 && listing.kind !== 'loading' ? (
          <SharedNow machine={machine} shares={shares} onManage={setShareTarget} />
        ) : null}
      </KeyboardAwareScrollView>
      {canShare ? (
        <ShareLinkSheet
          visible={shareTarget !== null}
          machine={machine}
          target={shareTarget}
          onClose={() => setShareTarget(null)}
        />
      ) : null}
    </Frame>
  );
}
