/**
 * The Sessions page's top in its "One title" look (Settings › Sessions, `sessionsPageTop`): the open Space's name, and
 * a grey line under it only while a computer has something to say. A tap opens the sheet with all of them, a swipe on
 * the list goes to the next one (SpaceSwipe.tsx).
 *
 * CDXC:Spaces 2026-12-27 DECISION: The user picked this over the row of Space icons ("I like option B. It's very good,
 * actually"), with the icon row, cleaned up, kept as the other choice of the setting. So a Space's name can be read
 * without trying icons, which supersedes the icon-only tiles of 2026-11-12 for this look.
 *
 * CDXC:Spaces 2026-12-28 DECISION: User (Q3464, picked "Yes, and the list shows only my order"; before it "allow me to
 * adjust the order in the list too"): with many Spaces the list has a search and is in the user's own order, which a
 * drag changes. With fewer than seven the sheet stays as it was.
 * SEE-ALSO: apps/desktop/src/app/native_sidebar/space_row_fit.rs (the desktop's row and list).
 *
 * CDXC:Spaces 2026-12-28 DECISION: No row of coloured dots, one for each Space, under the buttons: "i dont like the dots
 * thing at the top right with colors etc just remove it". The sheet still says which Space needs the user.
 *
 * CDXC:Spaces 2026-12-29 DECISION: The user, of the title at 25 points: "the active projects thing at the very top left is
 * huge, so it's getting cut off". So it is small enough for the usual names on a phone 360 wide, and grows with the
 * phone's text size only as far as the whole name fits (`titleScale`); only a name too long at its own size is cut.
 *
 * CDXC:Spaces 2026-12-29 DECISION: No number of chats under the name: "101 chats below the name of the space is useless".
 * A notice about a computer still stands there, inside the title's own height, so the list below never moves for it: the
 * name and the buttons go up a little, and the notice has the page's whole width below them, for a long computer name.
 */

import { useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import { useWasmMaskedText, useWasmMaskedTexts } from '../../broadcast/wasmMask';
import { tileStatusLines, type TileStatusCounts } from '../../contract/grouping';
import { SessionCopy, SessionGroupsCopy } from '../../copy';
import { SessionsPageCopy } from '../../copy/sessionsPage';
import type { SpaceRowItem } from '../../spaces/spaceFilter';
import { dropPosition, foundSpaces, MANY_SPACES, movedTo } from '../../spaces/spaceOrder';
import { GhostexRadii } from '../../theme/palette';
import { useAppearance } from '../../theme/useAppearance';
import BottomSheet from '../common/BottomSheet';
import { ReorderHandle, FixedHandle } from '../common/ReorderHandle';
import { useSheetMount } from '../common/useSheetMount';
import { ChevronDownGlyph, EyeGlyph, EyeOffGlyph } from './icons';
import { useSidebarInk } from './rows';
import { AutopilotGlyph, SpaceIcon } from './SpaceTabs';
import { tileStatusColor } from './StatusDotStack';

/** Each title's width at its unscaled size, kept so a name is measured once. */
const titleWidths = new Map<string, number>();

/** How far the title may grow with the phone's text size; as it is until both widths are known. */
function titleScale(title: string, rowWidth: number): number {
  const wanted = titleWidths.get(title) ?? 0;
  const room = rowWidth - TITLE_GAP - TITLE_ARROW;
  // A little less than fits: Android rounds the size up to a whole pixel, which would cut the last letters.
  return wanted === 0 ? 1 : Math.max(1, (room / wanted) * 0.96);
}

/** The title's height: 48, or with large text what a notice needs, kept while there is none (`styles.raised`). */
function topHeight(fontScale: number, scale: number): number {
  const row = Math.max(48 - 2 * RAISED, TITLE_LINE * Math.min(fontScale, scale));
  return Math.max(48, row - LINE_OVERLAP + NOTICE_LINE * fontScale);
}

export type SpacesTitleProps = {
  /** The row's order (SpaceTabs.tsx `spaceRowOrder`). */
  spaces: readonly SpaceRowItem[];
  selectedSpaceId: string;
  countsBySpaceId: Readonly<Record<string, TileStatusCounts>>;
  onSelect: (spaceId: string) => void;
  onSpaceMenu: (space: SpaceRowItem) => void;
  /** Whether the user can put this Space in another place: one of the computer's own, on a computer that answers. */
  canMove: (space: SpaceRowItem) => boolean;
  /** The movable Spaces in the order the user dragged them into. */
  onOrder: (spaceIds: readonly string[]) => void;
  /** The names of a Space's projects, for the line under it in the sheet; asked only while the sheet is open. */
  projectsIn: (spaceId: string) => string;
  autopilot?: { shown: boolean; counts: TileStatusCounts; onPress: () => void };
  /** Show Hidden, while the computer hides a Space or Autopilot; `counts` is what a hidden Autopilot waits on the user for. */
  hidden?: { shown: boolean; counts: TileStatusCounts | undefined; onPress: () => void };
  /** The workspace's tile (WorkspaceTile.tsx), in the sheet's top corner. */
  workspace?: ReactNode;
  /** What stands under the title: a notice about a computer or a status; null leaves the title alone. */
  line: ReactNode;
  /** The page's own menu, on a long press. */
  onMenu: () => void;
  /** What stands at the title's right. */
  buttons: ReactNode;
};

export default function SpacesTitle(props: SpacesTitleProps): ReactElement {
  const { spaces, selectedSpaceId, autopilot } = props;
  const appearance = useAppearance();
  const ink = useSidebarInk();
  const [open, setOpen] = useState(false);
  const { mounted: pickerMounted, done: pickerDone } = useSheetMount(open);
  const [titleRoom, setTitleRoom] = useState(0);
  const { fontScale } = useWindowDimensions();
  const [, setMeasured] = useState(0);
  const selected = spaces.find((space) => space.spaceId === selectedSpaceId);
  const maskedSelectedName = useWasmMaskedText(selected?.name ?? '');
  const title = autopilot?.shown === true ? SessionCopy.autopilotKindLabel : maskedSelectedName;
  const scale = titleScale(title, titleRoom);
  return (
    <>
      <View style={[styles.top, { minHeight: topHeight(fontScale, scale) }]}>
        <View style={styles.row}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={title}
            accessibilityHint={SessionsPageCopy.titleHint}
            accessibilityState={{ expanded: open }}
            onPress={() => setOpen(true)}
            onLongPress={props.onMenu}
            onLayout={(event) => setTitleRoom(event.nativeEvent.layout.width)}
            style={styles.title}
          >
            <Text
              style={[styles.titleText, { color: appearance.foreground }]}
              numberOfLines={1}
              maxFontSizeMultiplier={scale}
            >
              {title}
            </Text>
            <ChevronDownGlyph size={TITLE_ARROW} color={ink.muted} />
          </Pressable>
          <View style={[styles.buttons, props.line === null ? null : styles.raised]}>{props.buttons}</View>
        </View>
        {props.line === null ? null : (
          <View style={styles.line} pointerEvents="box-none">
            {props.line}
          </View>
        )}
        {titleWidths.has(title) ? null : (
          <View
            pointerEvents="none"
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={styles.measure}
          >
            <Text
              key={title}
              allowFontScaling={false}
              style={styles.titleText}
              onLayout={(event) => {
                titleWidths.set(title, Math.ceil(event.nativeEvent.layout.width));
                setMeasured((count) => count + 1);
              }}
            >
              {title}
            </Text>
          </View>
        )}
      </View>
      {pickerMounted ? (
        <SpacesPickerSheet {...props} open={open} onClose={() => setOpen(false)} onClosed={pickerDone} />
      ) : null}
    </>
  );
}

function SpacesPickerSheet(
  props: SpacesTitleProps & {
    open: boolean;
    onClose: () => void;
    onClosed: () => void;
  },
): ReactElement {
  const { spaces, selectedSpaceId, countsBySpaceId, onSelect, autopilot, hidden, workspace, open, onClose, onClosed } =
    props;
  const appearance = useAppearance();
  const ink = useSidebarInk();
  const [typed, setTyped] = useState('');
  const [drag, setDrag] = useState<{ id: string; dy: number } | null>(null);
  const frames = useRef(new Map<string, { y: number; height: number }>());
  useEffect(() => {
    if (open) setTyped('');
  }, [open]);
  const many = spaces.length >= MANY_SPACES;
  const movable = many && typed.trim().length === 0 ? spaces.filter(props.canMove).map((space) => space.spaceId) : [];
  const move = (spaceId: string, position: number): void => {
    const next = movedTo(movable, spaceId, position);
    if (next !== movable) props.onOrder(next);
  };
  const drop = (spaceId: string, dy: number): void => {
    setDrag(null);
    const frame = frames.current.get(spaceId);
    if (frame === undefined) return;
    move(spaceId, dropPosition(movable, spaceId, frame.y + frame.height / 2 + dy, frames.current));
  };
  const projectsBySpace = new Map(open ? spaces.map((space) => [space.spaceId, props.projectsIn(space.spaceId)]) : []);
  const mask = useWasmMaskedTexts(
    spaces.flatMap((space) => [
      space.name,
      space.joinedWorkspaceName ?? '',
      projectsBySpace.get(space.spaceId) ?? '',
    ]),
  );
  const found = open && many ? foundSpaces(spaces, typed) : spaces;
  const colorOf = (counts: TileStatusCounts | undefined): string | null =>
    counts === undefined ? null : tileStatusColor(counts);
  const row = (
    key: string,
    shown: boolean,
    icon: ReactNode,
    name: string,
    under: string,
    counts: TileStatusCounts | undefined,
    onPress: () => void,
    onLongPress: (() => void) | undefined,
    /** The row has a handle beside it, and the two share one highlight. */
    withHandle = false,
  ): ReactElement => {
    const color = colorOf(counts);
    return (
      <Pressable
        key={key}
        accessibilityRole="button"
        accessibilityState={{ selected: shown }}
        accessibilityLabel={[name, under, ...(counts === undefined ? [] : tileStatusLines(counts))]
          .filter((part) => part.length > 0)
          .join(', ')}
        accessibilityHint={onLongPress === undefined ? undefined : SessionsPageCopy.spaceMenuHint}
        onPress={() => {
          onClose();
          onPress();
        }}
        onLongPress={
          onLongPress === undefined
            ? undefined
            : () => {
                onClose();
                onLongPress();
              }
        }
        style={({ pressed }) => [styles.sheetRow, (shown && !withHandle) || (pressed && !shown) ? { backgroundColor: appearance.cardActive } : null]}
      >
        <View style={styles.lead}>{icon}</View>
        <View style={styles.words}>
          <Text
            style={[styles.name, shown ? styles.nameShown : null, { color: appearance.foreground }]}
            numberOfLines={2}
          >
            {name}
          </Text>
          {under.length > 0 ? (
            <Text style={[styles.under, { color: ink.muted }]} numberOfLines={1}>
              {under}
            </Text>
          ) : null}
        </View>
        {color !== null ? <View style={[styles.dot, { backgroundColor: color }]} /> : null}
      </Pressable>
    );
  };
  /**
   * A row that keeps its place, beside rows with a handle.
   *
   * CDXC:Spaces 2026-12-31 DECISION:
   * User, of the Spaces sheet: "here, please add the handle for active projects, but make it a little bit dimmed so all of them align their dots." So every row that can't be moved has the handle too, dimmed and without a function.
   */
  const fixedRow = (key: string, shown: boolean, line: ReactElement): ReactElement =>
    movable.length === 0 ? (
      line
    ) : (
      <View key={key} style={[styles.movable, shown ? { backgroundColor: appearance.cardActive } : null]}>
        <View style={styles.words}>{line}</View>
        <FixedHandle color={ink.muted} />
      </View>
    );
  const hiddenColor = colorOf(hidden?.counts);
  return (
    <BottomSheet visible={open} onClose={onClose} onClosed={onClosed} scrollEnabled={drag === null}>
      {/* Android's windows are outside the app's own gesture root. */}
      <GestureHandlerRootView style={styles.sheet}>
        <View style={styles.sheetHead}>
          <Text style={[styles.sheetTitle, { color: appearance.foreground }]} accessibilityRole="header">
            {SessionsPageCopy.spaces}
          </Text>
          {workspace}
        </View>
        {many ? (
          <TextInput
            accessibilityLabel={SessionsPageCopy.findSpace}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardAppearance={appearance.light ? 'light' : 'dark'}
            onChangeText={setTyped}
            onSubmitEditing={() => {
              const first = typed.trim().length > 0 ? found[0] : undefined;
              if (first === undefined) return;
              onClose();
              onSelect(first.spaceId);
            }}
            placeholder={SessionsPageCopy.findSpace}
            placeholderTextColor={appearance.muted}
            returnKeyType="go"
            style={[
              styles.search,
              { backgroundColor: appearance.input, borderColor: appearance.border, color: appearance.foreground },
            ]}
            value={typed}
          />
        ) : null}
        {found.length === 0 ? (
          <Text style={[styles.under, styles.none, { color: ink.muted }]}>{SessionsPageCopy.noSpaceFound}</Text>
        ) : null}
        {autopilot === undefined || typed.trim().length > 0
          ? null
          : fixedRow(
              'autopilot',
              autopilot.shown,
              row(
                'autopilot',
                autopilot.shown,
                <AutopilotGlyph size={LEAD} color={ink.muted} />,
                SessionCopy.autopilotKindLabel,
                '',
                autopilot.counts,
                autopilot.onPress,
                undefined,
                movable.length > 0,
              ),
            )}
        {found.map((space) => {
          const shown = space.spaceId === selectedSpaceId && autopilot?.shown !== true;
          const at = movable.indexOf(space.spaceId);
          const name = mask(space.name);
          const projects = mask(projectsBySpace.get(space.spaceId) ?? '');
          const from = space.joinedWorkspaceName === undefined ? '' : mask(space.joinedWorkspaceName);
          const under = [from, projects.toLowerCase() === name.toLowerCase() ? '' : projects]
            .filter((part) => part.length > 0)
            .join(' · ');
          const line = row(
            space.spaceId,
            shown,
            <View style={space.hidden ? styles.dimmed : null}>
              <SpaceIcon item={space} size={LEAD} />
            </View>,
            name,
            under,
            countsBySpaceId[space.spaceId],
            () => onSelect(space.spaceId),
            () => props.onSpaceMenu(space),
            movable.length > 0,
          );
          if (at < 0) return fixedRow(space.spaceId, shown, line);
          const dy = drag !== null && drag.id === space.spaceId ? drag.dy : null;
          return (
            // A view of its own from the start: one Android only makes once the row lifts takes the touch away.
            <View
              key={space.spaceId}
              collapsable={false}
              onLayout={(event) => {
                const { y, height } = event.nativeEvent.layout;
                frames.current.set(space.spaceId, { y, height });
              }}
              style={[
                styles.movable,
                dy === null
                  ? shown
                    ? { backgroundColor: appearance.cardActive }
                    : null
                  : [styles.lifted, { backgroundColor: appearance.cardActive, transform: [{ translateY: dy }] }],
              ]}
            >
              <View style={styles.words}>{line}</View>
              <ReorderHandle
                label={SessionGroupsCopy.tags.handleLabel(name, at + 1, movable.length)}
                color={ink.muted}
                onAccessibilityAction={(event) =>
                  move(space.spaceId, at + (event.nativeEvent.actionName === 'moveUp' ? -1 : 1))
                }
                onLift={() => setDrag({ id: space.spaceId, dy: 0 })}
                onMove={(moved) => setDrag({ id: space.spaceId, dy: moved })}
                onDrop={(moved) => drop(space.spaceId, moved)}
                onCancel={() => setDrag(null)}
              />
            </View>
          );
        })}
        {hidden === undefined || typed.trim().length > 0 ? null : (
          // It stays open: what comes back is in this list.
          <Pressable
            accessibilityRole="switch"
            accessibilityState={{ checked: hidden.shown }}
            accessibilityLabel={[SessionsPageCopy.showHidden, ...(hidden.counts === undefined ? [] : tileStatusLines(hidden.counts))].join(', ')}
            onPress={hidden.onPress}
            style={({ pressed }) => [
              styles.sheetRow,
              movable.length > 0 ? styles.besideHandles : null,
              pressed ? { backgroundColor: appearance.cardActive } : null,
            ]}
          >
            <View style={styles.lead}>
              {hidden.shown ? <EyeGlyph size={LEAD} color={ink.muted} /> : <EyeOffGlyph size={LEAD} color={ink.muted} />}
            </View>
            <Text style={[styles.words, styles.name, { color: ink.muted }]}>{SessionsPageCopy.showHidden}</Text>
            {hiddenColor === null ? null : <View style={[styles.dot, { backgroundColor: hiddenColor }]} />}
          </Pressable>
        )}
      </GestureHandlerRootView>
    </BottomSheet>
  );
}

const LEAD = 22;
const TITLE_GAP = 4;
const TITLE_ARROW = 18;
const TITLE_LINE = 26;
/** The notice's own line (MachineNotice.tsx). */
const NOTICE_LINE = 18;
const RAISED = 6;
const LINE_OVERLAP = 8;

const styles = StyleSheet.create({
  top: { paddingLeft: 4 },
  /** All of the height, or what a line under it leaves. */
  row: { flexGrow: 1, flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { flex: 1, minWidth: 0, alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center', gap: TITLE_GAP },
  titleText: { flexShrink: 1, fontSize: 20, lineHeight: TITLE_LINE, fontWeight: '700', letterSpacing: -0.2 },
  buttons: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  /** Up while a line stands under them; the bell's number has just room above. */
  raised: { marginVertical: -RAISED },
  /** Only as wide as its words, so the buttons above keep their taps; it may stand in the empty part under them. */
  line: { flexDirection: 'row', marginTop: -LINE_OVERLAP },
  /** Wide enough for any name; nobody sees it. */
  measure: { position: 'absolute', left: 0, top: 0, width: 2000, flexDirection: 'row', opacity: 0 },
  dot: { width: 9, height: 9, borderRadius: 5 },
  sheet: { paddingBottom: 12 },
  sheetHead: { flexDirection: 'row', alignItems: 'center', minHeight: 44, paddingHorizontal: 20, paddingBottom: 8 },
  sheetTitle: { flex: 1, fontSize: 20, lineHeight: 26, fontWeight: '700' },
  sheetRow: {
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingHorizontal: 20,
    paddingVertical: 8,
  },
  search: {
    marginHorizontal: 20,
    marginBottom: 8,
    height: 44,
    paddingHorizontal: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: GhostexRadii.input,
    fontSize: 16,
  },
  none: { paddingHorizontal: 20, paddingVertical: 12 },
  movable: { flexDirection: 'row', alignItems: 'center', paddingRight: 8 },
  lifted: { zIndex: 1, opacity: 0.92 },
  /** Its dot under the others': the handle's 44 and the room beside it. */
  besideHandles: { paddingRight: 20 + 44 + 8 },
  dimmed: { opacity: 0.4 },
  lead: { width: LEAD, alignItems: 'center' },
  words: { flex: 1, minWidth: 0 },
  name: { fontSize: 17, lineHeight: 22 },
  nameShown: { fontWeight: '600' },
  under: { fontSize: 14, lineHeight: 19 },
});
