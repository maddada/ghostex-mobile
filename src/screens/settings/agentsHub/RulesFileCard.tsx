/**
 * Needs attention's card for a rules file an agent doesn't read to the end: who stops where, what falls away, and
 * what to do about it. The computer finds it and holds the limits (server/src/agents_hub/rules_file_cut.rs in the
 * Ghostex repo); the words are in copy/agentsHub.ts, the same as the desktop's card (library_rules_file.rs).
 */

import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { useWasmMaskedText } from '../../../broadcast/wasmMask';
import { showToast } from '../../../components/common/appToast';
import { RulesFileCopy, rulesFileTitle, rulesReaderLine, rulesShortenPrompt } from '../../../copy/agentsHub';
import { useInventoryStore } from '../../../inventory/store';
import { machineNameById } from '../../../machines/store';
import type { RootStackParamList } from '../../../navigation/types';
import type { HubRulesFile } from '../../../settings/agentsHub';
import { receiveShared, settleShared } from '../../../share/shareInbox';
import { attachSessionKey } from '../../../terminal/sessions';
import { useAppearance } from '../../../theme/useAppearance';
import { newChatOpener } from '../../sessions-screen/newChatOpener';
import { NoticeCard } from '../SettingsControls';
import { useHub } from './parts';

export function RulesFileCard({ file, onHide, hiding }: { file: HubRulesFile; onHide: () => void; hiding: boolean }) {
  const { machine, projectPath, open } = useHub();
  const appearance = useAppearance();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const [starting, setStarting] = useState(false);
  const shown = useRef(true);
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);
  const lines = useWasmMaskedText(file.readers.map(rulesReaderLine).join('\n'));

  // The new chat's box takes the text the way it takes one another app shared: it goes in, and nothing is sent.
  const ask = async () => {
    const project = useInventoryStore
      .getState()
      .inventoriesByMachineId[machine.id]?.summary?.projects.find((entry) => entry.path === projectPath);
    const start = newChatOpener();
    if (project === undefined || start === null) {
      showToast(project === undefined ? RulesFileCopy.notFound : RulesFileCopy.failed, { error: true });
      return;
    }
    setStarting(true);
    const problem = await start(
      { machineId: machine.id, projectId: project.projectId, connected: true, label: machineNameById(machine.id) },
      {
        stillWanted: () => shown.current,
        onCreated: (sessionId) => {
          receiveShared([{ kind: 'text', text: rulesShortenPrompt(file) }]);
          settleShared(attachSessionKey(machine.id, sessionId));
          navigation.navigate('Sessions');
        },
      },
    );
    if (!shown.current) return;
    setStarting(false);
    if (problem !== null) showToast(problem, { error: true });
  };

  return (
    <NoticeCard
      icon="alert-triangle"
      iconColor={appearance.attention}
      title={rulesFileTitle(file)}
      action={{ label: RulesFileCopy.ask, onPress: () => void ask(), busy: starting, disabled: starting }}
      secondaryAction={{
        label: RulesFileCopy.open,
        onPress: () =>
          open({ kind: 'editor', path: file.path, title: file.name, strip: null, line: file.readers[0]?.line }),
      }}
      moreActions={[{ label: RulesFileCopy.hide, onPress: onHide, busy: hiding, disabled: hiding }]}
    >
      <View style={styles.lines}>
        {lines.split('\n').map((line) => (
          <Text key={line} selectable style={[styles.line, { color: appearance.muted }]}>
            {line}
          </Text>
        ))}
      </View>
    </NoticeCard>
  );
}

const styles = StyleSheet.create({
  lines: { gap: 6 },
  line: { fontSize: 13, lineHeight: 18 },
});
