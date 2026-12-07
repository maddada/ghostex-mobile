/**
 * Settings › Permissions › Allowed folders: folders outside a project where Autopilot may change and delete files,
 * on the computer picked on Settings › Permissions (settings/allowedFolders.ts has the user's decision). × removes a
 * folder at once; Add folder opens a field for a path on that computer, saved when it is sent.
 */

import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { PlusGlyph, XGlyph } from '../../components/sessions/icons';
import { PermissionsCopy } from '../../copy/permissions';
import { machineName } from '../../machines/store';
import { readAllowedFolders, saveAllowedFolders, type AllowedFoldersReading } from '../../settings/allowedFolders';
import { useAppearance } from '../../theme/useAppearance';
import { openAddComputer } from './openAddComputer';
import { usePermissionsComputer } from './permissionsComputer';
import { SettingsSection } from './SectionBoundary';
import { Caption, NoticeCard, SettingsScreenLayout, useSettingsStyles } from './SettingsControls';

const copy = PermissionsCopy.allowedFolders;

export default function AllowedFoldersPage() {
  const styles = useSettingsStyles();
  const appearance = useAppearance();
  const { machine } = usePermissionsComputer();
  const [reading, setReading] = useState<AllowedFoldersReading | null>(null);
  /** The path being typed, or null while no field is open. */
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const machineId = machine?.id ?? null;
  useEffect(() => {
    setReading(null);
    setError(null);
    setDraft(null);
    if (machine === null) return;
    let live = true;
    void readAllowedFolders(machine).then((next) => live && setReading(next));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [machineId]);

  if (machine === null)
    return (
      <SettingsScreenLayout>
        <NoticeCard
          icon="device-desktop"
          title="No computer yet"
          detail={PermissionsCopy.noComputers}
          action={{ label: 'Add a computer', onPress: openAddComputer }}
        />
      </SettingsScreenLayout>
    );

  const computer = machineName(machine);
  const folders = reading?.kind === 'values' ? reading.folders : [];

  const save = async (next: string[], added: string | null) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const answer = await saveAllowedFolders(machine, next);
    setBusy(false);
    if (answer.kind === 'failed') {
      setError(answer.message);
      void readAllowedFolders(machine).then(setReading);
      return;
    }
    setReading(answer);
    // The computer drops a folder it can't allow (the top folder of the disk, the home folder itself).
    if (added !== null && answer.kind === 'values' && answer.folders.length <= folders.length) {
      setError(copy.refused);
      return;
    }
    setDraft(null);
  };

  const add = () => {
    const path = (draft ?? '').trim();
    if (path.length === 0) {
      setDraft(null);
      return;
    }
    // Already in the list as typed: nothing to save.
    if (folders.includes(path.replace(/[\\/]+$/, ''))) {
      setDraft(null);
      return;
    }
    void save([...folders, path], path);
  };

  return (
    <SettingsScreenLayout intro={copy.intro(computer)}>
      {error !== null ? <NoticeCard tone="error" title={copy.failed} detail={error} /> : null}
      {reading?.kind === 'failed' ? (
        <NoticeCard
          tone="error"
          title="Couldn't read the folders"
          detail={reading.message}
          action={{ label: 'Try again', onPress: () => void readAllowedFolders(machine).then(setReading) }}
        />
      ) : null}
      {reading?.kind === 'unsupported' ? (
        <NoticeCard
          title="Update Ghostex first"
          detail={`Update Ghostex on ${computer} to set allowed folders from the phone.`}
        />
      ) : null}
      {reading?.kind === 'values' ? (
        <SettingsSection name="settings:permissions:allowed-folders">
          {folders.length === 0 && draft === null ? <Caption>{copy.empty}</Caption> : null}
          {folders.map((folder) => (
            <View key={folder} style={styles.row}>
              <Text style={[styles.rowLabel, local.path]} numberOfLines={1} ellipsizeMode="middle">
                {folder}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={copy.remove(folder)}
                disabled={busy}
                hitSlop={8}
                style={local.remove}
                onPress={() =>
                  void save(
                    folders.filter((entry) => entry !== folder),
                    null,
                  )
                }
              >
                <XGlyph size={14} color={appearance.mutedGlyph} />
              </Pressable>
            </View>
          ))}
          {draft !== null ? (
            <View style={styles.row}>
              <TextInput
                keyboardAppearance={appearance.light ? 'light' : 'dark'}
                accessibilityLabel={copy.entry}
                autoFocus
                autoCapitalize="none"
                autoCorrect={false}
                editable={!busy}
                returnKeyType="done"
                placeholder={copy.placeholder}
                placeholderTextColor={appearance.muted}
                style={[styles.rowLabel, local.field]}
                value={draft}
                onChangeText={setDraft}
                onSubmitEditing={add}
                onBlur={() => {
                  // An empty field is not kept once it is no longer being written.
                  if ((draft ?? '').trim().length === 0) setDraft(null);
                }}
              />
            </View>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={copy.add}
            disabled={busy}
            style={({ pressed }) => [styles.row, local.add, pressed ? styles.rowPressed : null]}
            onPress={() => (draft === null ? setDraft('') : add())}
          >
            <PlusGlyph size={18} color={appearance.foreground} />
            <Text style={styles.rowLabel}>{copy.add}</Text>
          </Pressable>
          <Caption>{copy.footer(computer)}</Caption>
        </SettingsSection>
      ) : null}
    </SettingsScreenLayout>
  );
}

const local = StyleSheet.create({
  path: { flex: 1 },
  field: { flex: 1, minHeight: 32, paddingVertical: 4 },
  remove: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  add: { justifyContent: 'flex-start' },
});
