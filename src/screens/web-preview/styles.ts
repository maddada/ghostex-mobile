/**
 * Shared styles for the Web preview port picker and preview screens, built from
 * the same design tokens as the rest of the app (GhostexPalette surfaces,
 * GhostexRadii, 1dp strokes).
 */

import { useMemo } from 'react';
import { useAppearance, type Appearance } from '../../theme/useAppearance';
import { StyleSheet } from 'react-native';

import { GhostexRadii, GhostexStrokeWidth } from '../../theme/palette';

/** Square toolbar button edge, also its minimum touch target. */
export const TOOLBAR_BUTTON_SIZE = 44;
/** The toolbar buttons' row in the iPhone Duo's status band, centred on the band's bar region. */
export const BAND_ROW_HEIGHT = 44;
/** The side padding of that row. */
export const BAND_ROW_PADDING = 8;
/** The toolbar's side padding. */
export const TOOLBAR_PADDING = 4;

const createStyles = (appearance: Appearance) => StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: appearance.background,
  },

  // Port picker -------------------------------------------------------------
  pickerContent: {
    padding: 16,
    paddingBottom: 32,
    gap: 10,
  },
  /** A section's title with a trailing action. */
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    marginTop: 12,
  },
  sectionHeaderTitle: {
    color: appearance.muted,
    fontSize: 13,
    fontWeight: '600',
  },
  portEntryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  portInput: {
    flex: 1,
    backgroundColor: appearance.input,
    borderRadius: GhostexRadii.input,
    borderWidth: GhostexStrokeWidth,
    borderColor: appearance.border,
    color: appearance.foreground,
    paddingHorizontal: 12,
    height: 48,
    fontSize: 15,
  },
  openButton: {
    height: 48,
    minWidth: 92,
    paddingHorizontal: 18,
    borderRadius: GhostexRadii.card,
    backgroundColor: appearance.primaryFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  openButtonDisabled: {
    opacity: 0.45,
  },
  openButtonLabel: {
    color: appearance.foreground,
    fontSize: 15,
    fontWeight: '700',
  },
  hint: {
    color: appearance.muted,
    fontSize: 12,
    lineHeight: 17,
  },
  hintUnderError: { opacity: 0 },
  hintError: { position: 'absolute', top: 0, left: 0, right: 0, color: appearance.danger },
  /** "Web pages" with its line, which always takes its room, and Refresh, also while a failed list hides it. */
  pagesHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginTop: 12,
    minHeight: 44,
  },
  pagesHeaderWords: { flex: 1, minWidth: 0, gap: 2 },
  pagesTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  pagesNote: { color: appearance.muted, fontSize: 12, lineHeight: 17 },
  pillButton: {
    paddingHorizontal: 14,
    minHeight: 32,
    borderRadius: GhostexRadii.pill,
    backgroundColor: appearance.neutralFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillButtonPressed: {
    backgroundColor: appearance.neutralFillPressed,
  },
  pillButtonLabel: {
    color: appearance.foreground,
    fontSize: 12,
    fontWeight: '600',
  },
  /** Refresh while it runs: a spinner in the place of its word, so the button keeps its size. */
  pillButtonLabelBusy: { opacity: 0 },
  pillButtonSpinner: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  listSection: {
    overflow: 'hidden',
    borderRadius: GhostexRadii.card,
    borderWidth: GhostexStrokeWidth,
    borderColor: appearance.border,
    backgroundColor: appearance.card,
  },
  portSections: { gap: 12 },
  portSectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    gap: 10,
    minHeight: 56,
  },
  portSectionTitle: { color: appearance.foreground, fontSize: 15, fontWeight: '600' },
  portSectionCount: { color: appearance.muted, fontSize: 13 },
  sectionChevron: { color: appearance.muted, fontSize: 16 },
  portPageTitle: { color: appearance.foreground, fontSize: 15, fontWeight: '600' },
  portFavicon: { width: 22, height: 22, resizeMode: 'contain' },
  storybookIcon: { color: '#ff4785', fontSize: 21, fontWeight: '800' },
  portRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 12,
    paddingVertical: 12,
    minHeight: 52,
  },
  portRowDivided: {
    borderTopWidth: GhostexStrokeWidth,
    borderTopColor: appearance.border,
  },
  portRowPressed: {
    backgroundColor: appearance.cardActive,
  },
  portRowIcon: {
    width: 28,
    height: 28,
    borderRadius: GhostexRadii.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: appearance.cardActive,
  },
  portRowBody: {
    flex: 1,
    gap: 2,
  },
  portRowDescription: {
    color: appearance.muted,
    fontSize: 12,
    lineHeight: 16,
  },
  placeholderLine: { borderRadius: 4, backgroundColor: appearance.cardActive },
  placeholderTitle: { width: '46%', height: 12, marginVertical: 3 },
  placeholderDetail: { width: '30%', height: 9, marginVertical: 3.5 },
  emptyRow: {
    color: appearance.muted,
    fontSize: 12,
    paddingVertical: 10,
  },
  errorBannerBody: {
    color: appearance.danger,
    fontSize: 13,
    lineHeight: 18,
  },

  // Preview -----------------------------------------------------------------
  toolbar: {
    backgroundColor: appearance.background,
    borderBottomWidth: GhostexStrokeWidth,
    borderBottomColor: appearance.border,
    paddingHorizontal: TOOLBAR_PADDING,
    paddingBottom: 2,
  },
  /** The header's one row, equally tall while the address is edited. */
  toolbarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: TOOLBAR_BUTTON_SIZE,
  },
  toolbarButtons: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  /** In the iPhone Duo's status band (VerticalBarArea): the row floats there, out of the toolbar's flow. */
  bandToolbarButtons: {
    position: 'absolute',
    height: BAND_ROW_HEIGHT,
    paddingHorizontal: BAND_ROW_PADDING,
  },
  toolbarButton: {
    width: TOOLBAR_BUTTON_SIZE,
    height: TOOLBAR_BUTTON_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: GhostexRadii.card,
  },
  toolbarButtonPressed: {
    backgroundColor: appearance.cardActive,
  },
  toolbarButtonDisabled: {
    opacity: 0.3,
  },
  /** The short address: the touch is as tall as the buttons, the pill in it a little lower. */
  addressTouch: {
    flex: 1,
    minWidth: 0,
    minHeight: TOOLBAR_BUTTON_SIZE,
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  addressPill: {
    minHeight: 36,
    borderRadius: GhostexRadii.pill,
    borderWidth: GhostexStrokeWidth,
    borderColor: appearance.border,
    backgroundColor: appearance.input,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
  },
  addressPillText: {
    color: appearance.foreground,
    fontSize: 14,
  },
  addressField: {
    flex: 1,
    minWidth: 0,
    minHeight: 36,
    marginLeft: 4,
    borderRadius: GhostexRadii.pill,
    borderWidth: GhostexStrokeWidth,
    borderColor: appearance.muted,
    backgroundColor: appearance.input,
    paddingHorizontal: 14,
    paddingVertical: 0,
    color: appearance.foreground,
    fontSize: 14,
  },
  addressCancel: {
    minHeight: TOOLBAR_BUTTON_SIZE,
    minWidth: TOOLBAR_BUTTON_SIZE,
    paddingHorizontal: 10,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: GhostexRadii.card,
  },
  addressCancelLabel: {
    color: appearance.foreground,
    fontSize: 14,
  },
  /** Over the page while the address is edited: dimmed, and a tap on it goes back to the page. */
  addressScrim: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  /** What is wrong with the address, over the top of the page, so the page doesn't move for it. */
  addressAlert: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: appearance.background,
    borderBottomWidth: GhostexStrokeWidth,
    borderBottomColor: appearance.border,
  },
  /** A browser pane's toolbar: one row under the pane's title bar. */
  paneToolbar: {
    backgroundColor: appearance.background,
    borderBottomWidth: GhostexStrokeWidth,
    borderBottomColor: appearance.border,
    paddingHorizontal: 4,
    paddingVertical: 0,
  },
  webview: {
    flex: 1,
    backgroundColor: appearance.background,
  },
  /** Behind the page itself: white as in a browser, so a page that sets no background keeps its black text readable. */
  webPage: {
    flex: 1,
    backgroundColor: '#ffffff',
  },
  stateSurface: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    gap: 12,
  },
  stateTitle: {
    color: appearance.foreground,
    fontSize: 15,
    fontWeight: 'bold',
    textAlign: 'center',
  },
  stateBody: {
    color: appearance.muted,
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
  },
  stateActions: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 4,
  },
  /** Everything below the toolbar: the WebView and anything drawn over it. */
  contentArea: {
    flex: 1,
  },
  /**
   * The failure surface when it covers a WebView that is still mounted: the
   * page keeps its history and its scroll position behind an opaque sheet, so
   * Retry can put the same document back rather than rebuild it.
   */
  failureOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: appearance.background,
  },
  /** Spinner over the page already on screen while the next forward opens. */
  /** The page's load progress, a thin bar along the top edge of the page. */
  progressTrack: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    height: 3,
  },
  progressFill: {
    height: 3,
    backgroundColor: appearance.accent,
  },
});

/** Cached styles of the existing colour model for this shared surface. */
export function useWebPreviewStyles() {
  const appearance = useAppearance();
  return useMemo(() => createStyles(appearance), [appearance]);
}
