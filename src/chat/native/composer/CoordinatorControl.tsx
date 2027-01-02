/** The crown in a coordinator's chat box, which opens its Control panel. */

import { useState } from 'react';
import { Pressable } from 'react-native';

import ControlPanelSheet from '../../../coordinators/control-panel/ControlPanelSheet';
import type { CoordinatorDraft } from '../../../coordinators/controlPanel';
import { t } from '../../../i18n';
import type { MachineConnectionTarget } from '../../../machines/credentials';
import { useTranscriptTheme } from '../transcript/theme';
import { Glyph } from './icons';

export function CoordinatorControl({
  machine,
  projectId,
  sessionId,
  initial,
  onDraft,
  onChat,
}: {
  machine: MachineConnectionTarget;
  projectId: string;
  /** '' for a coordinator that isn't started yet: its first message starts it with what `onDraft` was given last. */
  sessionId: string;
  initial: CoordinatorDraft | undefined;
  onDraft: (draft: CoordinatorDraft | undefined) => void;
  onChat: (text: string) => void;
}) {
  const P = useTranscriptTheme();
  const [isOpen, setOpen] = useState(false);
  const label = t('Control panel');
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={initial === undefined ? label : `${label}, ${t('Changed here')}`}
        hitSlop={4}
        onPress={() => setOpen(true)}
        style={({ pressed }) => ({
          flexShrink: 0,
          height: 25,
          paddingHorizontal: 8,
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: 999,
          borderWidth: 1,
          borderColor: P.ink(0.1),
          backgroundColor: pressed ? P.ink(0.08) : 'transparent',
        })}
      >
        <Glyph name="coordinator-crown-points" size={14} color={initial === undefined ? P.cardMuted : P.foreground} />
      </Pressable>
      <ControlPanelSheet
        visible={isOpen}
        machine={machine}
        projectId={projectId}
        sessionId={sessionId}
        initial={initial}
        onDraft={(draft) => onDraft(draft ?? undefined)}
        onChat={onChat}
        onClose={() => setOpen(false)}
      />
    </>
  );
}
