/**
 * CDXC:Projects 2026-12-15 DECISION: user (Q1584 to Q1586, "Projects with several folders"): a project keeps a main folder plus extra folders, shown behind a folder count chip on the project header that unfolds the folder rows ("Count chip, folders on expand"), on the desktop and the phone. SEE-ALSO: server/src/domain/project_folders.rs, packages/gx-core/src/sidebar_menu/project_folders.rs, apps/desktop/src/app/native_sidebar/project_folders.rs.
 *
 * The chip shows only on a project with extra folders and counts every folder (the main one too). Its tap folds or
 * unfolds the folder rows above the project's chats (on a closed project it opens the project with the rows shown);
 * which projects show their rows is kept per computer with the list's other folds (./collapseStore.ts). A folder row
 * opens its menu (screens/sessions-screen/sidebar-menus.ts `projectFolderMenu`) on a press or a long press; the phone
 * has no Open Folder and no Add Folder…, since it can neither open nor pick a folder on the computer.
 */

import { useMemo, type ReactElement } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useWasmMaskedTexts } from '../../broadcast/wasmMask';

import type { ProjectHeaderItem } from '../../contract/grouping';
import { projectFolderLabels } from '../../screens/sessions-screen/sidebar-menus';
import { FoldersGlyph } from '../../session-menu/glyphs';
import { useCollapseStore } from './collapseStore';
import { FolderGlyph, StarGlyph } from './icons';
import { CHAT_ROW_HEIGHT, LIST_EDGE, LIST_GAP, LIST_ICON, LIST_MARGIN } from './ChatRow';
import { ds, inkStyleSheets, inkWash, useSidebarInk } from './rows';

/** The extra folders the header's chip and rows list; empty for a one-folder project. */
function extraFoldersOf(header: ProjectHeaderItem): readonly string[] {
  return header.extraFolders ?? [];
}

/** Whether the project's folder rows are unfolded on this computer's list. */
function useProjectFoldersExpanded(machineId: string, projectKey: string): boolean {
  return useCollapseStore((state) => (state.expandedProjectFoldersByMachine[machineId] ?? []).includes(projectKey));
}

/** A folder's name as its row and its menu's title show it; `folder` null is the main folder. */
export function projectFolderLabel(header: ProjectHeaderItem, folder: string | null): string {
  const extras = extraFoldersOf(header);
  const labels = projectFolderLabels({ main: header.projectPath, extras });
  if (folder === null) return labels[0];
  const index = extras.indexOf(folder);
  return index >= 0 ? labels[index + 1] : header.title;
}

/** The project header's folder count chip: a folders icon and the number of folders, main folder included. */
export function ProjectFoldersChip({
  machineId,
  header,
}: {
  machineId: string;
  header: ProjectHeaderItem;
}): ReactElement | null {
  const ink = useSidebarInk();
  const styles = chipInkStyles(ink);
  const expanded = useProjectFoldersExpanded(machineId, header.projectKey);
  const extras = extraFoldersOf(header);
  if (extras.length === 0) return null;
  const shown = expanded && !header.collapsed;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={shown ? 'Hide folders' : 'Show folders'}
      accessibilityState={{ expanded: shown }}
      hitSlop={{ top: 12, bottom: 12, left: 8, right: 8 }}
      onPress={() => {
        const collapse = useCollapseStore.getState();
        if (header.collapsed) collapse.openProjectFolders(machineId, header.projectKey);
        else collapse.toggleProjectFolders(machineId, header.projectKey);
      }}
      style={({ pressed }) => [styles.chip, shown ? styles.chipOpen : null, pressed ? styles.chipPressed : null]}
    >
      <FoldersGlyph size={14} color={ink.muted} />
      <Text style={styles.count}>{extras.length + 1}</Text>
    </Pressable>
  );
}

/** The folder rows the chip unfolds: the starred main folder, then each extra folder, in the session rows' indent. */
export function ProjectFolderRows({
  machineId,
  header,
  onMenu,
}: {
  machineId: string;
  header: ProjectHeaderItem;
  /** Opens the folder's menu; null is the main folder. */
  onMenu: (folder: string | null) => void;
}): ReactElement | null {
  const ink = useSidebarInk();
  const styles = rowInkStyles(ink);
  const expanded = useProjectFoldersExpanded(machineId, header.projectKey);
  const extras = extraFoldersOf(header);
  const shown = extras.length > 0 && !header.collapsed && expanded;
  const labels = useMemo(
    () => (shown ? projectFolderLabels({ main: header.projectPath, extras }) : []),
    [extras, header.projectPath, shown],
  );
  const maskText = useWasmMaskedTexts(labels);
  if (!shown) return null;
  const folders: (string | null)[] = [null, ...extras];
  return (
    <View>
      {folders.map((folder, index) => {
        const shownLabel = maskText(labels[index] ?? '');
        return (
          <Pressable
            key={folder ?? ':main'}
            accessibilityRole="button"
            accessibilityLabel={folder === null ? `${shownLabel}, main folder` : shownLabel}
            accessibilityHint="Opens the folder's options"
            style={({ pressed }) => [styles.row, pressed ? styles.rowPressed : null]}
            onPress={() => onMenu(folder)}
            onLongPress={() => onMenu(folder)}
          >
            <View style={styles.icon}>
              {folder === null ? (
                <StarGlyph size={17} color={ink.muted} />
              ) : (
                <FolderGlyph size={17} color={ink.muted} />
              )}
            </View>
            <Text style={styles.name} numberOfLines={1}>
              {shownLabel}
            </Text>
            {folder === null ? <Text style={styles.mainLabel}>main</Text> : null}
          </Pressable>
        );
      })}
    </View>
  );
}

/** The header chips' card and border (the Space and workspace tiles' `chipCard` / `chipBorder`). */
const chipInkStyles = inkStyleSheets((ink) =>
  StyleSheet.create({
    chip: {
      flexDirection: 'row',
      alignItems: 'center',
      flexShrink: 0,
      gap: 4,
      height: 22,
      paddingHorizontal: 4,
      borderRadius: 11,
    },
    chipOpen: {
      backgroundColor: ink.chipSelected,
    },
    chipPressed: {
      backgroundColor: inkWash(ink, 0.12),
    },
    count: {
      color: ink.muted,
      fontSize: 13,
      lineHeight: 18,
      fontVariant: ['tabular-nums'],
    },
  }),
);

/** A chat's geometry in the project list (ChatRow.tsx): in from the project's icon, the name beside it. */
const rowInkStyles = inkStyleSheets((ink) =>
  StyleSheet.create({
    row: {
      minHeight: CHAT_ROW_HEIGHT,
      flexDirection: 'row',
      alignItems: 'center',
      paddingLeft: LIST_EDGE,
      paddingRight: LIST_MARGIN,
      gap: LIST_GAP,
    },
    rowPressed: { backgroundColor: inkWash(ink, 0.06) },
    icon: { width: LIST_ICON, alignItems: 'center' },
    name: { flexShrink: 1, color: ink.text, fontSize: ds(15.5), lineHeight: ds(20), fontWeight: '300' },
    mainLabel: { flexShrink: 0, color: ink.muted, fontSize: 13, lineHeight: 18 },
  }),
);
