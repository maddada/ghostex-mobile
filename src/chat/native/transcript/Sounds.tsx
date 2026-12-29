/**
 * The players under a message: the sounds an agent's tool made and the sound files the message links (the core's
 * `sounds`, packages/gx-chat-core/src/transcript/sounds.rs in the main repo). Desktop: `native_chat/sounds.rs`.
 * Holding one opens the menu a held file link opens.
 */

import { memo, useMemo } from 'react';
import { Text, View } from 'react-native';

import { SoundPlayer, type SoundLook } from '../../../components/sound/SoundPlayer';
import type { SoundSource } from '../../../components/sound/soundStage';
import { SoundCopy } from '../../../copy/player';
import { computerBrowserLinkPath, computerFileUrl, viewerProject } from '../../../docs/mediaStream';
import { useMachinesStore } from '../../../machines/store';
import { gxserverPhoneOrigin } from '../../../webPreview/machineLinks';
import { useOptionalNativeChatUi, useTranscriptEnv, type NativeChatUi } from './context';
import { arr, obj, str, type JsonRecord } from './json';
import { OWNS_HOLD } from './messageSelection';
import { steadyHold } from './steadyHold';
import { openTranscriptMenu } from './transcriptMenuStore';

/** How long Play waits for a sound the computer is still saving. */
const WAIT_FOR_FILE_MS = 90_000;
const LOOK_EVERY_MS = 1_000;

/** The address on the phone that streams the sound at `path` of this chat's computer. */
async function soundAddress(ui: NativeChatUi, path: string): Promise<string> {
  const machine = useMachinesStore.getState().machines.find((candidate) => candidate.id === ui.homeMachineId);
  if (machine === undefined) throw new Error('This computer is not on the phone any more.');
  const project = viewerProject(machine.id, ui.projectId);
  const absolute = /^(\/|[a-z]:[\\/])/iu.test(path);
  if (absolute && project !== null) return computerFileUrl(machine, path, project);
  const link = await computerBrowserLinkPath(machine, path, ui.projectId, ui.sessionId);
  return `${await gxserverPhoneOrigin(machine)}${link}`;
}

async function whenSaved(coming: boolean, look: () => Promise<string>): Promise<string> {
  const until = Date.now() + (coming ? WAIT_FOR_FILE_MS : 0);
  for (;;) {
    try {
      return await look();
    } catch (error) {
      if (Date.now() >= until) throw error;
      await new Promise((resolve) => setTimeout(resolve, LOOK_EVERY_MS));
    }
  }
}

function Sound({ sound, ui, look }: { sound: JsonRecord; ui: NativeChatUi; look: SoundLook }) {
  const path = str(sound, 'path');
  const name = str(sound, 'name');
  const coming = str(sound, 'state') === 'coming';
  const lengthMs = typeof sound.lengthMs === 'number' ? sound.lengthMs : undefined;
  const source = useMemo<SoundSource>(
    () => ({
      key: `${ui.homeMachineId ?? ''}\n${ui.projectId}\n${ui.sessionId}\n${path}`,
      name: name.length > 0 ? name : SoundCopy.unnamed,
      ...(lengthMs === undefined ? {} : { lengthMs }),
      address: () => whenSaved(coming, () => soundAddress(ui, path)),
    }),
    [ui, path, name, coming, lengthMs],
  );
  return (
    // `OWNS_HOLD`: the hold stays the sound's, not the message's menu.
    <View nativeID={OWNS_HOLD} {...steadyHold(() => openTranscriptMenu({ href: path }))} style={{ width: '100%' }}>
      <SoundPlayer source={source} look={look} />
    </View>
  );
}

/** Why there is no sound to play, or null when there is one. */
function noSoundLine(sound: JsonRecord): string | null {
  const failure = str(sound, 'failure');
  if (failure.length > 0) return `${SoundCopy.notMade} ${failure}`;
  return str(sound, 'state') === 'ended' || str(sound, 'path').length === 0 ? SoundCopy.linkEnded : null;
}

export const Sounds = memo(function Sounds({ sounds }: { sounds: unknown }) {
  const { theme } = useTranscriptEnv();
  const ui = useOptionalNativeChatUi();
  const list = arr(sounds)
    .map((entry) => obj(entry))
    .filter((entry): entry is JsonRecord => entry !== null);
  if (list.length === 0 || ui === null) return null;
  const look: SoundLook = {
    fill: theme.panel,
    border: theme.border,
    foreground: theme.foreground,
    muted: theme.muted,
    accent: theme.controlPrimary,
    onAccent: theme.background,
    error: theme.error,
  };
  return (
    <View style={{ width: '100%', gap: 6, paddingVertical: 2 }}>
      {list.map((sound, index) => {
        const line = noSoundLine(sound);
        return line === null ? (
          <Sound key={index} sound={sound} ui={ui} look={look} />
        ) : (
          <Text key={index} style={{ color: theme.muted, fontSize: 13, lineHeight: 18 }}>
            {line}
          </Text>
        );
      })}
    </View>
  );
});
