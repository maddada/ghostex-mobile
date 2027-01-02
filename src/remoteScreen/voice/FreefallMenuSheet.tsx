/**
 * Options sheets (`…`) for Freefall and Voice Agent inside `VoiceAgentDock`.
 */

import type { ReactNode } from 'react';
import Modal from '../../components/common/AppModal';
import { useModalFadeMount, useSheetMount } from '../../components/common/useSheetMount';
import { CheckGlyph } from '../../components/onboarding/SetupIcons';
import { RemoteScreenVoiceCopy } from '../../copy/remoteScreen';
import type { Appearance } from '../../theme/useAppearance';
import { ListRow, REMOTE_SCREEN_COLORS, SectionLabel, SectionList, ViewerSheet, viewerFg74 } from '../ui';
import type { VoiceDockStyles } from './dockStyles';
import type { FreefallInputMode } from './freefallApi';
import type { VoiceDockController } from './hooks';

export type FreefallMenuSheetProps = {
  dock: VoiceDockController;
  host: string;
  positioned: boolean;
  appearance: Appearance;
  styles: VoiceDockStyles;
  freefallMenuOpen: boolean;
  onCloseFreefallMenu: () => void;
  agentMenuOpen: boolean;
  onCloseAgentMenu: () => void;
  agentTypeOpen: boolean;
  onToggleAgentTypeOpen: () => void;
};

function HostedViewerModal({
  visible,
  positioned,
  onRequestClose,
  children,
}: {
  visible: boolean;
  positioned: boolean;
  onRequestClose: () => void;
  children: (onClosed: () => void) => ReactNode;
}) {
  const viewer = useSheetMount(visible);
  const modal = useModalFadeMount(viewer.mounted, positioned);
  if (!modal.mounted) return null;
  if (positioned) return <>{children(viewer.done)}</>;
  return (
    <Modal
      visible={viewer.mounted}
      transparent
      statusBarTranslucent
      animationType="none"
      onRequestClose={onRequestClose}
      onDismiss={modal.done}
    >
      {viewer.mounted ? children(viewer.done) : null}
    </Modal>
  );
}

export function FreefallMenuSheet({
  dock,
  host,
  positioned,
  appearance,
  styles,
  freefallMenuOpen,
  onCloseFreefallMenu,
  agentMenuOpen,
  onCloseAgentMenu,
  agentTypeOpen,
  onToggleAgentTypeOpen,
}: FreefallMenuSheetProps) {
  return (
    <>
      <HostedViewerModal visible={freefallMenuOpen} positioned={positioned} onRequestClose={onCloseFreefallMenu}>
        {(onClosed) => {
          const ff = dock.freefall;
          const st = ff.state;
          const fg74 = viewerFg74(appearance);
          return (
            <ViewerSheet
              visible={freefallMenuOpen}
              onClose={onCloseFreefallMenu}
              onClosed={onClosed}
              title={RemoteScreenVoiceCopy.freefallMenuTitle}
              testID="freefall-options-sheet"
            >
              <SectionLabel>{RemoteScreenVoiceCopy.whatFreefallMayDo}</SectionLabel>
              <SectionList flush>
                {(
                  [
                    {
                      mode: 'dry-run' as FreefallInputMode,
                      title: RemoteScreenVoiceCopy.modeDryRunTitle,
                      detail: RemoteScreenVoiceCopy.modeDryRunDetail,
                      show: true,
                    },
                    {
                      mode: 'background' as FreefallInputMode,
                      title: RemoteScreenVoiceCopy.modeBackgroundTitle,
                      detail: RemoteScreenVoiceCopy.modeBackgroundDetail,
                      show: st?.backgroundAvailable === true,
                    },
                    {
                      mode: 'drive' as FreefallInputMode,
                      title: RemoteScreenVoiceCopy.modeDriveTitle,
                      detail: RemoteScreenVoiceCopy.modeDriveDetail,
                      show: st?.allowDrive === true,
                    },
                  ] as const
                )
                  .filter((item) => item.show)
                  .map((item) => (
                    <ListRow
                      key={item.mode}
                      title={item.title}
                      detail={item.detail}
                      right={st?.inputMode === item.mode ? <CheckGlyph size={18} color={appearance.accent} /> : null}
                      onPress={() => {
                        onCloseFreefallMenu();
                        if (item.mode !== '') void ff.setInputMode(item.mode);
                      }}
                    />
                  ))}
              </SectionList>

              <SectionLabel>{RemoteScreenVoiceCopy.computerMicrophoneSection}</SectionLabel>
              <SectionList flush>
                <ListRow
                  title={RemoteScreenVoiceCopy.listenOnComputerMic(host)}
                  detail={
                    st?.live
                      ? RemoteScreenVoiceCopy.computerMicListening(host)
                      : RemoteScreenVoiceCopy.computerMicTurnsOn(host)
                  }
                  value={st?.live ? RemoteScreenVoiceCopy.on : RemoteScreenVoiceCopy.off}
                  valueColor={st?.live ? REMOTE_SCREEN_COLORS.slow : fg74}
                  onPress={() => {
                    onCloseFreefallMenu();
                    void ff.setLive(!(st?.live ?? false));
                  }}
                />
                {st?.live ? (
                  <ListRow
                    title={
                      st.muted
                        ? RemoteScreenVoiceCopy.unmuteComputerMic(host)
                        : RemoteScreenVoiceCopy.muteComputerMic(host)
                    }
                    onPress={() => {
                      onCloseFreefallMenu();
                      void ff.setMuted(!st.muted);
                    }}
                  />
                ) : null}
              </SectionList>

              <SectionList flush style={styles.sheetDangerGroup}>
                <ListRow
                  title={RemoteScreenVoiceCopy.turnOffFreefall}
                  destructive
                  onPress={() => {
                    onCloseFreefallMenu();
                    void ff.turnOff();
                  }}
                />
              </SectionList>
            </ViewerSheet>
          );
        }}
      </HostedViewerModal>
      <HostedViewerModal visible={agentMenuOpen} positioned={positioned} onRequestClose={onCloseAgentMenu}>
        {(onClosed) => {
          const va = dock.voiceAgent;
          return (
            <ViewerSheet
              visible={agentMenuOpen}
              onClose={onCloseAgentMenu}
              onClosed={onClosed}
              title={RemoteScreenVoiceCopy.voiceAgentMenuTitle}
              testID="voice-agents-options-sheet"
            >
              <SectionLabel>{RemoteScreenVoiceCopy.callControlsSection}</SectionLabel>
              <SectionList flush>
                <ListRow
                  title={agentTypeOpen ? RemoteScreenVoiceCopy.hideTextInput : RemoteScreenVoiceCopy.typeAMessage}
                  detail={RemoteScreenVoiceCopy.typeAMessageDetail}
                  onPress={() => {
                    onCloseAgentMenu();
                    onToggleAgentTypeOpen();
                  }}
                />
                <ListRow
                  title={RemoteScreenVoiceCopy.callModeTitle}
                  detail={
                    va.callMode === 'pushToTalk'
                      ? RemoteScreenVoiceCopy.holdToSpeak
                      : RemoteScreenVoiceCopy.callModeHandsFreeDetail
                  }
                  value={
                    va.callMode === 'pushToTalk'
                      ? RemoteScreenVoiceCopy.callModePtt
                      : RemoteScreenVoiceCopy.callModeRegular
                  }
                  onPress={() => {
                    onCloseAgentMenu();
                    va.setCallMode(va.callMode === 'pushToTalk' ? 'regular' : 'pushToTalk');
                  }}
                />
                <ListRow
                  title={RemoteScreenVoiceCopy.stopSpeakingTitle}
                  detail={RemoteScreenVoiceCopy.stopSpeakingDetail}
                  onPress={() => {
                    onCloseAgentMenu();
                    va.interrupt();
                  }}
                />
              </SectionList>
            </ViewerSheet>
          );
        }}
      </HostedViewerModal>
    </>
  );
}
