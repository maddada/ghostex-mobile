/**
 * Space row, the phone's counterpart to the desktop sidebar's Spaces row
 * (apps/desktop/src/app/native_sidebar/selectors.rs `render_native_sidebar_space_row`): the
 * Active projects star first, then the selected machine's Spaces in their manual order (Sidebar
 * organization sync), then the built-in "Other" view last.
 *
 * There is no "All Projects" view any more — Other shows exactly what no Space
 * claims (src/spaces/otherSpace.ts) — so the row is always a complete cover of
 * the machine's projects.
 *
 * CDXC:Spaces 2026-11-12 DECISION: User: the phone's Space chips match the desktop's Spaces row:
 * icon-only tiles (no names), bigger icons, the desktop's order. Each tile holds the Space's icon in the Space's own
 * color (the Gray Space in the list's muted ink, like the desktop's header grey). With no names on the tiles, a long
 * press opens the Space's menu, titled with its name, and each tile's accessibility label carries the name.
 *
 * CDXC:Spaces 2026-12-28 DECISION: User, asked whether this row should get the desktop's new tabs: "Same as the
 * computer". So no tile has a fill or an outline, the open Space has a short line under it, a thin line runs under the
 * whole row, only the open Space's icon is at full strength (the dots keep their full colour), and the tabs spread over
 * the row, or scroll when they do not fit (desktop native_sidebar/space_tabs.rs). This supersedes the fill behind the
 * open Space of 2026-12-27; what the user said then stays: the row is a choice of the Sessions page (Settings ›
 * Sessions, "Icon row"; the other is SpacesTitle.tsx), with tiles of one width.
 *
 * Each tile shows the status of the sessions it holds with the desktop Space's one dot, the most
 * urgent state's colour (TileCornerDot; selectors.rs, CDXC:Spaces 2026-11-20 in grouping.ts), a
 * small dot inside the tile's top-right corner as on the desktop since 2026-11-21.
 * The long-press menu lists the counts under the Space's name.
 *
 * CDXC:Workspaces 2026-11-26 SEE-ALSO: the DECISION at `SidebarWorkspace::show_spaces_from` in
 * packages/gx-protocol/src/side_state.rs. Another workspace's Spaces this one shows follow Other
 * after a hairline, as on the desktop; their tiles carry no label, and their accessibility label
 * and long-press menu name the workspace.
 */

import { Fragment, useEffect, useRef, type ReactElement, type ReactNode } from 'react';
import {
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type ScrollViewInstance,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import { useWasmMaskedTexts } from '../../broadcast/wasmMask';
import { COMMAND_ICONS } from '../../assets/tablerIcons.generated';
import { useDiscoveredIconUri } from '../../inventory/projectIcons';
import { ACTIVE_SPACE_COLOR, ACTIVE_SPACE_ICON, ACTIVE_SPACE_ID } from '../../spaces/activeProjects';
import { OTHER_SIDEBAR_SPACE_ICON, OTHER_SIDEBAR_SPACE_ID, OTHER_SIDEBAR_SPACE_LABEL } from '../../spaces/otherSpace';
import { tileStatusLines, type TileStatusCounts } from '../../contract/grouping';
import { SessionCopy } from '../../copy';
import type { SpaceRowItem } from '../../spaces/spaceFilter';
import { GhostexStrokeWidth } from '../../theme/palette';
import {
  inkStyleSheets,
  hasChosenTile,
  ProjectIcon,
  ProjectPicture,
  SIDEBAR_BACKGROUND,
  useProjectPictureUri,
  useSidebarInk,
  type SidebarInk,
} from './rows';
import { BellOffGlyph } from '../../notifications/icons';
import { StarGlyph } from './icons';
import { TileCornerDot, tileStatusColor } from './StatusDotStack';

/** The Active projects star, first in the row (src/spaces/activeProjects.ts), in the desktop star's yellow. */
export const ACTIVE_ROW_ITEM: SpaceRowItem = {
  spaceId: ACTIVE_SPACE_ID,
  name: 'Active projects',
  icon: ACTIVE_SPACE_ICON,
  color: ACTIVE_SPACE_COLOR,
};

const OTHER_ROW_ITEM: SpaceRowItem = {
  spaceId: OTHER_SIDEBAR_SPACE_ID,
  name: OTHER_SIDEBAR_SPACE_LABEL,
  icon: OTHER_SIDEBAR_SPACE_ICON,
  color: '#4f5663',
};

/** The desktop's Gray Space, in either of its stored values (space_editor_modal.rs `is_space_gray`). */
function isSpaceGray(color: string): boolean {
  const value = color.trim().toLowerCase();
  return value === '#4f5663' || value === '#808080';
}

/** The color a Space's icon draws in (selectors.rs): its own, the Gray Space in the list's muted ink. */
export function spaceIconColor(color: string, ink: Pick<SidebarInk, 'muted'>): string {
  return isSpaceGray(color) ? ink.muted : color;
}

/** The line under the open Space: its own colour, the Gray Space in the list's full ink. */
function spaceLineColor(item: SpaceRowItem, ink: SidebarInk): string {
  if (item.spaceId === ACTIVE_SPACE_ID) return ACTIVE_SPACE_COLOR;
  return isSpaceGray(item.color) ? ink.selectedText : item.color;
}

/** A Space's icon at a menu row's 14 (the Space menu's Show Space row). */
export function spaceMenuIcon(item: SpaceRowItem, ink: Pick<SidebarInk, 'muted'>): ReactElement {
  if (item.spaceId === ACTIVE_SPACE_ID) return <StarGlyph size={14} color={ACTIVE_SPACE_COLOR} filled />;
  if (item.icon === SPACE_COLOR_TILE_ICON) return <SpaceColorTile size={14} color={spaceIconColor(item.color, ink)} />;
  const Icon = COMMAND_ICONS[item.icon] ?? COMMAND_ICONS.stack;
  return <Icon size={14} color={spaceIconColor(item.color, ink)} />;
}

/**
 * The icon id of a Space drawn as a plain square of its colour, with no icon (the Space editor's Color only).
 *
 * CDXC:Spaces 2026-12-09 SEE-ALSO: the DECISION at `SPACE_COLOR_TILE_ICON` in packages/gx-protocol/src/side_state.rs.
 */
const SPACE_COLOR_TILE_ICON = 'colorTile';

/** A square of the Space's colour, the desktop tile's 20pt square at 5pt corners (native_sidebar/space_drag.rs). */
function SpaceColorTile({ size, color }: { size: number; color: string }): ReactElement {
  return <View style={{ width: size, height: size, borderRadius: size / 4, backgroundColor: color }} />;
}

/**
 * The row's tiles in order: the star (while on), the workspace's own Spaces, Other, then the Spaces
 * of the other workspaces it shows. A swipe on the list steps through it (SpaceSwipe.tsx).
 */
export function spaceRowOrder(spaces: readonly SpaceRowItem[], activeProjects: boolean): SpaceRowItem[] {
  const own = spaces.filter((space) => space.joinedWorkspaceName === undefined);
  const joined = spaces.filter((space) => space.joinedWorkspaceName !== undefined);
  return [...(activeProjects ? [ACTIVE_ROW_ITEM] : []), ...own, OTHER_ROW_ITEM, ...joined];
}

export default function SpaceTabs({
  spaces,
  selectedSpaceId,
  countsBySpaceId,
  onSelect,
  activeProjects = false,
  onSpaceMenu,
  leading,
  spacesShown = true,
  autopilot,
  style,
}: {
  /** The machine's own Spaces, in order; the star leads them and Other is appended here. */
  spaces: readonly SpaceRowItem[];
  selectedSpaceId: string;
  /** spaceSessionCounts: what each tile's status dot draws. */
  countsBySpaceId: Readonly<Record<string, TileStatusCounts>>;
  onSelect: (spaceId: string) => void;
  /** The computer shows the Active projects star (its `sidebarActiveProjects`); it leads the row. */
  activeProjects?: boolean;
  /** A long press on a tile: that Space's menu (the star's has Remove Active projects), as the desktop's right click. */
  onSpaceMenu?: (item: SpaceRowItem) => void;
  /**
   * The workspace tile (WorkspaceTile.tsx), drawn first with a hairline after it while Spaces
   * follow, as the desktop's row leads with it (CDXC:Workspaces 2026-11-20).
   */
  leading?: ReactNode;
  /** False when the computer has no Spaces and the row is there only for `leading` or `autopilot`. */
  spacesShown?: boolean;
  /**
   * The Autopilot tile, after `leading` (drawerModel.ts `autopilotBlocks`, CDXC:Autopilot 2026-12-05 there): absent
   * while no computer has an Autopilot row. `counts` is what its rows wait on the user for.
   */
  autopilot?: { shown: boolean; counts: TileStatusCounts; onPress: () => void };
  /** Overrides for the row's own box. */
  style?: StyleProp<ViewStyle>;
}) {
  const items = spacesShown ? spaceRowOrder(spaces, activeProjects) : [];
  // Space and workspace names are the user's own: masked in Broadcast mode (they are read out only).
  const maskName = useWasmMaskedTexts(items.flatMap((item) => [item.name, item.joinedWorkspaceName ?? '']));
  const ink = useSidebarInk();
  const styles = spaceStyles(ink);
  // When the row scrolls, a Space picked off screen (a swipe on the list) is scrolled into view.
  const scrollRef = useRef<ScrollViewInstance>(null);
  const tileFrames = useRef(new Map<string, { x: number; width: number }>());
  const rowWidth = useRef(0);
  const scrollX = useRef(0);
  const showSelected = (animated: boolean): void => {
    const frame = tileFrames.current.get(selectedSpaceId);
    if (frame === undefined || rowWidth.current === 0) return;
    if (frame.x < scrollX.current) scrollRef.current?.scrollTo({ x: frame.x, animated });
    else if (frame.x + frame.width > scrollX.current + rowWidth.current)
      scrollRef.current?.scrollTo({ x: frame.x + frame.width - rowWidth.current, animated });
  };
  useEffect(() => showSelected(true), [selectedSpaceId]);
  return (
    <View style={[styles.bar, style]}>
      <View style={styles.barLine} />
      <ScrollView
        ref={scrollRef}
        onLayout={(event) => {
          rowWidth.current = event.nativeEvent.layout.width;
          showSelected(false);
        }}
        onScroll={(event) => {
          scrollX.current = event.nativeEvent.contentOffset.x;
        }}
        scrollEventThrottle={64}
        contentContainerStyle={styles.row}
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.scroll}
      >
        {leading}
        {leading !== undefined && (autopilot !== undefined || items.length > 0) ? (
          <View style={styles.divider} />
        ) : null}
        {autopilot !== undefined ? <AutopilotTile autopilot={autopilot} styles={styles} ink={ink} /> : null}
        {autopilot !== undefined && items.length > 0 ? <View style={styles.divider} /> : null}
        {items.map((item, index) => {
          const selected = item.spaceId === selectedSpaceId;
          // The hairline before the first of another workspace's Spaces (the desktop's 1x16 between the groups).
          const joinedStart =
            item.joinedWorkspaceName !== undefined && items[index - 1]?.joinedWorkspaceName === undefined;
          const star = item.spaceId === ACTIVE_SPACE_ID;
          const sessionCounts = countsBySpaceId[item.spaceId];
          // The Space being shown has its sessions on screen, so only the other tiles carry a status dot (desktop `assemble.rs`).
          const counts = sessionCounts === undefined || selected ? undefined : sessionCounts;
          const hasStatus = counts !== undefined && tileStatusColor(counts) !== null;
          const name = star
            ? maskName(item.name)
            : item.joinedWorkspaceName === undefined
              ? `Space ${maskName(item.name)}`
              : `Space ${maskName(item.name)}, ${maskName(item.joinedWorkspaceName)} workspace`;
          const tile = (
            <Pressable
              accessibilityRole="tab"
              accessibilityLabel={hasStatus ? [name, ...tileStatusLines(counts)].join(', ') : name}
              accessibilityHint="Long press for the Space's menu"
              accessibilityState={{ selected }}
              key={item.spaceId}
              onPress={() => onSelect(item.spaceId)}
              onLongPress={onSpaceMenu === undefined ? undefined : () => onSpaceMenu(item)}
              onLayout={(event) => {
                const { x, width } = event.nativeEvent.layout;
                tileFrames.current.set(item.spaceId, { x, width });
                // The row's first draw has no frames yet when the effect above runs.
                if (selected) showSelected(false);
              }}
              style={({ pressed }) => [styles.tile, pressed && !selected ? styles.tilePressed : null]}
            >
              <View style={styles.iconBox}>
                <View style={item.muted ? styles.iconMuted : selected ? null : styles.iconQuiet}>
                  <SpaceIcon item={item} size={SPACE_ICON_SIZE} grey={ink.selectedText} />
                </View>
                {item.muted ? (
                  <View style={styles.mutedBell}>
                    <BellOffGlyph size={12} color={ink.muted} />
                  </View>
                ) : null}
                {hasStatus ? (
                  <TileCornerDot counts={counts} ringColor={ink.light ? '#FFFFFF' : SIDEBAR_BACKGROUND} border={0} />
                ) : null}
              </View>
              {selected ? <View style={[styles.openLine, { backgroundColor: spaceLineColor(item, ink) }]} /> : null}
            </Pressable>
          );
          return joinedStart ? (
            <Fragment key={item.spaceId}>
              <View style={styles.divider} />
              {tile}
            </Fragment>
          ) : (
            tile
          );
        })}
      </ScrollView>
    </View>
  );
}

/** The plane of the Autopilot list. */
export function AutopilotGlyph({ size, color }: { size: number; color: string }): ReactElement {
  const Icon = COMMAND_ICONS.plane ?? COMMAND_ICONS.stack;
  return <Icon size={size} color={color} />;
}

/** A Space as its tile and its row in the sheet draw it: the star, its project's icon or logo, else its own icon. */
export function SpaceIcon({
  item,
  size,
  grey,
}: {
  item: SpaceRowItem;
  size: number;
  /** What the Gray Space draws in instead of the list's muted ink: full ink in the row, where the tabs that are not open are quieter as a whole. */
  grey?: string;
}): ReactElement {
  const ink = useSidebarInk();
  if (item.spaceId === ACTIVE_SPACE_ID) return <StarGlyph size={size} color={ACTIVE_SPACE_COLOR} filled />;
  const Icon = COMMAND_ICONS[item.icon] ?? COMMAND_ICONS.stack;
  const color = grey !== undefined && isSpaceGray(item.color) ? grey : spaceIconColor(item.color, ink);
  return (
    <SpaceGlyph
      item={item}
      fallback={
        item.icon === SPACE_COLOR_TILE_ICON ? (
          <SpaceColorTile size={SPACE_LOGO_SIZE} color={color} />
        ) : (
          <Icon size={size} color={color} />
        )
      }
    />
  );
}

/** The Autopilot tile: a Space's tab with the plane (the desktop rail's Autopilot icon), selected while it is shown. */
function AutopilotTile({
  autopilot,
  styles,
  ink,
}: {
  autopilot: NonNullable<Parameters<typeof SpaceTabs>[0]['autopilot']>;
  styles: ReturnType<typeof spaceStyles>;
  ink: SidebarInk;
}): ReactElement {
  // Like a Space tile, its dot shows only while its rows are not on screen.
  const hasStatus = !autopilot.shown && tileStatusColor(autopilot.counts) !== null;
  const name = SessionCopy.autopilotKindLabel;
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityLabel={hasStatus ? [name, ...tileStatusLines(autopilot.counts)].join(', ') : name}
      accessibilityHint={SessionCopy.autopilotTileHint}
      accessibilityState={{ selected: autopilot.shown }}
      onPress={autopilot.onPress}
      style={({ pressed }) => [styles.tile, pressed && !autopilot.shown ? styles.tilePressed : null]}
    >
      <View style={styles.iconBox}>
        <View style={autopilot.shown ? null : styles.iconQuiet}>
          <AutopilotGlyph size={SPACE_ICON_SIZE} color={ink.selectedText} />
        </View>
        {hasStatus ? (
          <TileCornerDot counts={autopilot.counts} ringColor={ink.light ? '#FFFFFF' : SIDEBAR_BACKGROUND} border={0} />
        ) : null}
      </View>
      {autopilot.shown ? <View style={[styles.openLine, { backgroundColor: ink.selectedText }]} /> : null}
    </Pressable>
  );
}

/**
 * Tile height, and with it the row's: fixed so content cannot resize it. The desktop's 36pt tab
 * and 16pt icon, grown for a finger.
 */
export const SPACE_CHIP_HEIGHT = 44;
const SPACE_ICON_SIZE = 20;
/** The logo's side, a little larger than the desktop tile's 20pt logo (native_sidebar/space_drag.rs). */
const SPACE_LOGO_SIZE = 22;

/**
 * The icon of the Space's first project while its tile follows it, else its uploaded logo in its own colours, else
 * `fallback` (its icon): also while a picture's ref is still being fetched.
 *
 * CDXC:Spaces 2026-12-07 SEE-ALSO: the DECISION at `is_space_logo` in packages/gx-protocol/src/side_state.rs.
 */
function SpaceGlyph({ item, fallback }: { item: SpaceRowItem; fallback: ReactElement }): ReactElement {
  const uri = useDiscoveredIconUri({ discoveredIconDataUrl: item.logo ?? '', discoveredIconRef: item.logoRef ?? '' });
  const projectUri = useProjectPictureUri(item.projectIcon);
  const own =
    uri.length === 0 ? fallback : <Image accessibilityIgnoresInvertColors source={{ uri }} style={logoStyles.logo} />;
  if (item.projectIcon !== undefined && hasChosenTile(item.projectIcon)) {
    return <ProjectIcon icon={item.projectIcon} title={item.name} size={SPACE_LOGO_SIZE} />;
  }
  return <ProjectPicture uri={projectUri} size={SPACE_LOGO_SIZE} fallback={own} />;
}

const logoStyles = StyleSheet.create({
  logo: { width: SPACE_LOGO_SIZE, height: SPACE_LOGO_SIZE, borderRadius: 4 },
});

/** A tile's width: with more of them than fit, the row scrolls. */
const SPACE_TILE_WIDTH = 42;

const spaceStyles = inkStyleSheets((ink) =>
  StyleSheet.create({
    /*
     * A horizontal ScrollView takes its height from its content and inherits
     * `flexShrink: 1` from ScrollView's base style, so in a column beside a
     * filling list it is the first thing Yoga squeezes. The row is one tile tall
     * by definition, so it says so and opts out of shrinking.
     */
    bar: {
      marginTop: 2,
      height: SPACE_CHIP_HEIGHT,
      flexGrow: 0,
      flexShrink: 0,
    },
    /** The thin line under the whole row, which stays while the tabs scroll. */
    barLine: {
      position: 'absolute',
      left: 0,
      right: 0,
      bottom: 0,
      height: 1,
      backgroundColor: ink.light ? 'rgba(0,0,0,0.14)' : 'rgba(255,255,255,0.14)',
    },
    scroll: {
      height: SPACE_CHIP_HEIGHT,
    },
    row: {
      // As wide as the row at least, so the tabs spread over it while they fit.
      flexGrow: 1,
      justifyContent: 'space-between',
      flexDirection: 'row',
      alignItems: 'center',
      gap: 2,
    },
    tile: {
      width: SPACE_TILE_WIDTH,
      height: SPACE_CHIP_HEIGHT,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 12,
    },
    /** The short line under the open tab. */
    openLine: {
      position: 'absolute',
      left: 10,
      right: 10,
      bottom: 0,
      height: 2,
      borderRadius: 1,
    },
    tilePressed: {
      backgroundColor: ink.light ? 'rgba(38,38,38,0.08)' : 'rgba(200,205,213,0.08)',
    },
    /** The hairline after the workspace tile and before another workspace's Spaces (the desktop's 1×16 at the sidebar's foreground 12%). */
    divider: {
      width: 1,
      height: 18,
      flexShrink: 0,
      backgroundColor: ink.light ? 'rgba(0,0,0,0.12)' : 'rgba(255,255,255,0.12)',
    },
    /** Holds the icon with its status dot at the corner. */
    iconBox: {
      width: 32,
      height: 32,
      alignItems: 'center',
      justifyContent: 'center',
    },
    iconMuted: { opacity: 0.5 },
    mutedBell: { position: 'absolute', top: 0, right: 0 },
    /** Every tab but the open one (desktop `QUIET_TAB`). */
    iconQuiet: {
      opacity: 0.6,
    },
  }),
);
