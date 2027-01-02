/**
 * A coordinator's Control panel: four pages under one bar of their names, a dot on those with something that is not as
 * in Settings or waits for the user. The coordinator's menu opens it, the crown in its chat does, and with an empty
 * `sessionId` it is where a coordinator that isn't started yet is set up.
 *
 * CDXC:Coordinators 2027-01-02 DECISION: see ../controlPanel.ts.
 */

import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  Pressable,
  StyleSheet,
  Text,
  View,
  type ScrollViewInstance,
} from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { Masked } from '../../broadcast/Masked';
import { Glyph } from '../../chat/native/composer/icons';
import { openSessionTab, projectTitle, sessionTitle, stageComposerInsert } from '../../chat/native/sessionShell';
import ActionSheet, { type ActionSheetItem } from '../../components/common/ActionSheet';
import Modal from '../../components/common/AppModal';
import { NoticeCard } from '../../components/common/NoticeCard';
import PromptDialog from '../../components/common/PromptDialog';
import KeyboardAvoidingContainer from '../../components/common/keyboard/KeyboardAvoidingContainer';
import KeyboardAwareScrollView from '../../components/common/keyboard/KeyboardAwareScrollView';
import { useKeyboardTop } from '../../components/common/keyboard/keyboardFrame';
import { useModalSafeArea } from '../../components/common/modalSafeArea';
import { showToast } from '../../components/common/toastStore';
import { useModalFadeMount } from '../../components/common/useSheetMount';
import { t } from '../../i18n';
import { sentText } from '../../i18n/sentText';
import type { MachineConnectionTarget } from '../../machines/credentials';
import { READABLE_COLUMN, useSettingsStyles } from '../../screens/settings/SettingsControls';
import { useAppearance } from '../../theme/useAppearance';
import { useHoldAutoReload } from '../../updates/reloadRestore';
import { changedHere, chatRequest, differences, PAGES, type CoordinatorDraft, type PageId } from '../controlPanel';
import { useControlPanel } from '../useControlPanel';
import { MemoryPage } from './MemoryPage';
import { ModelsPage } from './ModelsPage';
import { OverviewPage } from './OverviewPage';
import { ReadView, SuggestionView, TextView } from './PartViews';
import { PlaybookPage } from './PlaybookPage';
import type { PageProps, Part } from './parts';

/** A panel that is quickly there never flashes a wait. */
const LOADING_DELAY_MS = 250;
/** A rule's or a note's buttons, under the box it is changed in. */
const ROW_BUTTONS = 56;

const PAGE_VIEWS = { overview: OverviewPage, models: ModelsPage, memory: MemoryPage, playbook: PlaybookPage };

export type ControlPanelSheetProps = {
  visible: boolean;
  machine: MachineConnectionTarget;
  projectId: string;
  /** '' for a coordinator that isn't started yet. */
  sessionId: string;
  /** What one that isn't started yet was given before, and where its draft goes: null when it starts as it would anyway. */
  initial?: CoordinatorDraft | undefined;
  onDraft?: (draft: CoordinatorDraft | null) => void;
  /** Puts the start of a message in the coordinator's chat, for "Change it in the chat". */
  onChat?: (text: string) => void;
  onClose: () => void;
  /** The sheet has finished leaving: another one can open now (iOS shows one at a time). */
  onClosed?: () => void;
};

export default function ControlPanelSheet(props: ControlPanelSheetProps) {
  const { mounted, done } = useModalFadeMount(props.visible);
  const { onClosed } = props;
  if (!mounted) return null;
  return (
    <ControlPanelWindow
      {...props}
      onClosed={() => {
        done();
        onClosed?.();
      }}
    />
  );
}

/** A coordinator a menu was opened on. */
export type PanelOf = { machine: MachineConnectionTarget; projectId: string; sessionId: string };

/** The Control panel a menu opens; null closes it. "Change it in the chat" opens the coordinator's chat. */
export function MenuControlPanel({
  of,
  goToChat,
  onClose,
}: {
  of: PanelOf | null;
  /** From the list of chats: shows the chat that was opened. */
  goToChat?: (chat: { sessionKey: string; machineId: string; title: string }) => void;
  onClose: () => void;
}) {
  const [last, setLast] = useState(of);
  if (of !== null && of !== last) setLast(of);
  const shown = of ?? last;
  if (shown === null) return null;
  const { machine, projectId, sessionId } = shown;
  return (
    <ControlPanelSheet
      key={`${machine.id}:${projectId}:${sessionId}`}
      visible={of !== null}
      machine={machine}
      projectId={projectId}
      sessionId={sessionId}
      onChat={(text) => {
        stageComposerInsert(machine.id, projectId, sessionId, text);
        void openSessionTab(machine, sessionId, projectId).then(
          (sessionKey) => goToChat?.({ sessionKey, machineId: machine.id, title: sessionTitle(machine.id, sessionId) }),
          // The words wait in that chat's box.
          (error) => showToast(error instanceof Error ? error.message : String(error), { error: true }),
        );
      }}
      onClose={onClose}
    />
  );
}

function ControlPanelWindow({
  visible,
  machine,
  projectId,
  sessionId,
  initial,
  onDraft,
  onChat,
  onClose,
  onClosed,
}: ControlPanelSheetProps) {
  const { background } = useAppearance();
  const { store, state } = useControlPanel({
    machine,
    projectId,
    sessionId,
    initial: initial ?? null,
    onDraft: (draft) => onDraft?.(draft),
  });
  const [page, setPage] = useState<PageId>('overview');
  const [opened, setOpened] = useState<Part | null>(null);
  useHoldAutoReload(visible, 'coordinator-control');
  const { panel, draft } = state;
  // A suggestion that was taken back or replaced closes.
  const part = opened?.type === 'suggestion' && opened.id !== panel?.pending?.id ? null : opened;
  const turn = (action: () => void): void => {
    Keyboard.dismiss();
    store.turn();
    action();
  };
  const back = (): void => turn(() => setOpened(null));
  const leave = (): void => {
    Keyboard.dismiss();
    store.leave(onClose);
  };
  const props: PageProps | null =
    panel === null || draft === null
      ? null
      : {
          machine,
          store,
          state,
          panel,
          draft,
          fresh: sessionId === '',
          project: projectTitle(machine.id, projectId),
          go: (next) => turn(() => setPage(next)),
          open: (next) => turn(() => setOpened(next)),
          close: leave,
        };
  return (
    /* A page's own colour is see-through over the theme's picture, and nothing but white lies behind a window. */
    <Modal
      animationType="slide"
      presentationStyle="pageSheet"
      backdropColor={background}
      visible={visible}
      onRequestClose={part === null ? leave : back}
      onDismiss={onClosed}
    >
      <SafeAreaProvider>
        {/* Android's windows are outside the app's own gesture root. */}
        <GestureHandlerRootView style={local.fill}>
          <Frame>
            <Header
              title={
                part === null
                  ? t('Control panel')
                  : part.type === 'text'
                    ? part.label
                    : t(part.type === 'read' ? 'Playbook' : 'Your coordinator suggests a change')
              }
              name={sessionId === '' ? t('New coordinator') : sessionTitle(machine.id, sessionId)}
              leaving={state.leaving}
              onBack={part === null ? leave : back}
            >
              {part === null && props !== null ? <MoreMenu {...props} onChat={onChat} onClose={onClose} /> : null}
            </Header>
            {part === null && props !== null ? <PageBar {...props} page={page} /> : null}
            <Problem {...{ store, state }} />
            {props === null ? (
              state.error === '' ? (
                <Loading />
              ) : null
            ) : part === null ? (
              <Page key={page} {...props} page={page} />
            ) : part.type === 'suggestion' ? (
              <SuggestionView {...props} back={back} />
            ) : part.type === 'text' ? (
              <TextView {...props} path={part.path} label={part.label} />
            ) : (
              <ReadView {...props} back={back} />
            )}
          </Frame>
        </GestureHandlerRootView>
      </SafeAreaProvider>
    </Modal>
  );
}

// Measured inside the window: an iOS page sheet already starts below the clock, while the same one fills the Android
// window.
function Frame({ children }: React.PropsWithChildren) {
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

function Header({
  title,
  name,
  leaving,
  onBack,
  children,
}: React.PropsWithChildren<{ title: string; name: string; leaving: boolean; onBack: () => void }>) {
  const styles = useSettingsStyles();
  const { foreground, muted } = useAppearance();
  return (
    <View style={[READABLE_COLUMN, local.header]}>
      <Pressable accessibilityRole="button" accessibilityLabel={t('Back')} onPress={onBack} style={local.button}>
        {/* What was changed last is still on its way to the computer. */}
        {leaving ? (
          <ActivityIndicator size="small" color={muted} />
        ) : (
          <Glyph name="chevron-left" size={24} color={foreground} />
        )}
      </Pressable>
      <View style={local.fill}>
        <Text accessibilityRole="header" numberOfLines={2} style={[styles.cardLabel, local.title]}>
          {title}
        </Text>
        {name === '' ? null : (
          <Text numberOfLines={1} style={styles.linkDescription}>
            <Masked text={name} />
          </Text>
        )}
      </View>
      {children}
    </View>
  );
}

/** The four pages; a dot says that one has something of its own. */
function PageBar({ panel, draft, go, page }: PageProps & { page: PageId }) {
  const { foreground, muted, panel: card, neutralFillPressed } = useAppearance();
  return (
    <View style={[READABLE_COLUMN, local.barSides]}>
      <View accessibilityRole="tablist" style={[local.bar, { backgroundColor: card }]}>
        {PAGES.map(({ id, title }) => {
          const isOn = id === page;
          const count = differences(panel, draft, id);
          const why =
            count === 0
              ? null
              : id === 'overview'
                ? t('Your coordinator suggests a change')
                : id === 'memory'
                  ? t('It heard this in the chat. Keep it?')
                  : changedHere(count);
          return (
            <Pressable
              key={id}
              accessibilityRole="tab"
              accessibilityLabel={why === null ? t(title) : `${t(title)}, ${why}`}
              accessibilityState={{ selected: isOn }}
              onPress={() => {
                if (!isOn) go(id);
              }}
              style={[local.tab, isOn ? { backgroundColor: neutralFillPressed } : null]}
            >
              <View>
                <Text numberOfLines={1} style={[local.tabText, { color: isOn ? foreground : muted }]}>
                  {t(title)}
                </Text>
                {count === 0 ? null : <View style={[local.dot, { backgroundColor: foreground }]} />}
              </View>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function Page({ page, ...props }: PageProps & { page: PageId }) {
  const styles = useSettingsStyles();
  const scroll = useRef<ScrollViewInstance>(null);
  const View_ = PAGE_VIEWS[page];
  return (
    <KeyboardAwareScrollView
      ref={scroll}
      roomBelow={ROW_BUTTONS}
      style={READABLE_COLUMN}
      contentContainerStyle={[styles.list, local.page]}
    >
      <View_ {...props} />
    </KeyboardAwareScrollView>
  );
}

/** Why the panel couldn't be read, or why a change isn't saved, with what can be done about it. */
function Problem({ store, state }: Pick<PageProps, 'store' | 'state'>) {
  if (state.error === '') return null;
  const isRead = state.panel !== null;
  const isUnsaved = isRead && store.isUnsaved();
  return (
    <View style={[READABLE_COLUMN, local.problem]}>
      <NoticeCard
        tone="error"
        icon="alert-circle"
        title={sentText(t(state.error))}
        action={
          isUnsaved || !isRead
            ? { label: 'Try again', onPress: () => (isRead ? store.save() : void store.refresh()) }
            : null
        }
        secondaryAction={isUnsaved ? { label: 'Put it back', onPress: () => store.putBack() } : null}
      />
    </View>
  );
}

function Loading() {
  const styles = useSettingsStyles();
  const { muted } = useAppearance();
  const [isLate, setLate] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), LOADING_DELAY_MS);
    return () => clearTimeout(timer);
  }, []);
  if (!isLate) return null;
  return (
    <View style={local.loading}>
      <ActivityIndicator size="small" color={muted} />
      <Text style={styles.linkDescription}>{t('Loading Control panel…')}</Text>
    </View>
  );
}

type Menu = 'more' | 'profiles' | 'name';

/** What is done with the whole panel: profiles, Settings for everything, and asking for a change in the chat. */
function MoreMenu({
  store,
  panel,
  fresh,
  onChat,
  onClose,
}: PageProps & { onChat?: ((text: string) => void) | undefined; onClose: () => void }) {
  const { foreground } = useAppearance();
  const [menu, setMenu] = useState<Menu | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  /** What follows once the open sheet is gone: iOS shows one at a time. */
  const next = useRef<(() => void) | null>(null);
  const closed = (): void => {
    const then = next.current;
    next.current = null;
    then?.();
  };
  const choice = (key: string, label: string, then: () => void): ActionSheetItem => ({
    key,
    label,
    onPress: () => {
      next.current = then;
      setMenu(null);
    },
  });
  const profiles = Object.keys(panel.profiles ?? {}).sort((a, b) => a.localeCompare(b));
  const items = [
    ...(profiles.length === 0 ? [] : [choice('load', t('Load profile…'), () => setMenu('profiles'))]),
    choice('save', t('Save as profile…'), () => {
      setProblem(null);
      setMenu('name');
    }),
    choice('settings', t('Use Settings for everything'), () => store.useSettings()),
    ...(fresh || onChat === undefined
      ? []
      : [
          choice('chat', t('Change it in the chat'), () =>
            store.leave(() => {
              onClose();
              onChat(chatRequest());
            }),
          ),
        ]),
  ];
  const save = async (typed: string): Promise<void> => {
    const name = typed.trim();
    if (name === '') return setProblem(t('Enter a name first.'));
    setSaving(true);
    const worked = await store.saveProfile(name);
    setSaving(false);
    if (worked) return setMenu(null);
    setProblem(sentText(t(store.getState().error)));
  };
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('More')}
        onPress={() => setMenu('more')}
        style={local.button}
      >
        <Glyph name="dots" size={20} color={foreground} />
      </Pressable>
      <ActionSheet
        visible={menu === 'more'}
        title={t('Control panel')}
        items={items}
        onClose={() => setMenu(null)}
        onClosed={closed}
      />
      <ActionSheet
        visible={menu === 'profiles'}
        title={t('Load profile')}
        items={profiles.map((name) => choice(name, name, () => store.loadProfile(name)))}
        onClose={() => setMenu(null)}
        onClosed={closed}
      />
      <PromptDialog
        visible={menu === 'name'}
        title={t('Save as profile')}
        body={t('Keeps the models, the switches and the playbook. What it is for and what it remembers stay here.')}
        placeholder={t('Name')}
        error={problem}
        confirmLabel={t('Save')}
        busy={isSaving}
        onSubmit={(name) => void save(name)}
        onCancel={() => setMenu(null)}
      />
    </>
  );
}

const local = StyleSheet.create({
  fill: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 4, paddingVertical: 8 },
  button: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 18, fontWeight: '600' },
  barSides: { paddingHorizontal: 12, paddingBottom: 4 },
  bar: { flexDirection: 'row', flexWrap: 'wrap', borderRadius: 10, padding: 3 },
  tab: {
    flexGrow: 1,
    minHeight: 32,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
    borderRadius: 8,
  },
  tabText: { fontSize: 13 },
  dot: { position: 'absolute', top: 0, right: -8, width: 5, height: 5, borderRadius: 3 },
  page: { paddingTop: 0 },
  problem: { paddingHorizontal: 12, paddingTop: 8 },
  loading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 24 },
});
