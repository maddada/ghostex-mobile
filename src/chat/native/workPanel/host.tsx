/**
 * Where a chat's Work panel is drawn: over the whole terminal screen, its tabs too, which the chat itself cannot reach.
 * A view and no `Modal`, so the pages, cards and Reply sheets its rows open come up over it on the iPhone as well, which
 * shows one window at a time (`AppModal.tsx`), and so it can stay as it is while another chat is in front.
 */
import {
  createContext,
  use,
  useContext,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
  type Context,
  type ReactElement,
  type ReactNode,
} from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';

import { ChatArtTopContext } from '../../../theme/ScreenArtBackdrop';
import { ChatShownContext } from '../chatShown';
import { PageHostContext } from '../cards/PageSheet';
import { PANEL_CONTEXTS } from '../transcript/context';

type Panel = { shown: boolean; open: boolean; view: ReactElement };

class PanelLayer {
  private panels: ReadonlyMap<string, Panel> = new Map();
  private readonly listeners = new Set<() => void>();
  read = () => this.panels;
  covered = () => [...this.panels.values()].some(({ shown, open }) => shown && open);
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  set(key: string, panel: Panel | null) {
    const next = new Map(this.panels);
    if (panel === null) next.delete(key);
    else next.set(key, panel);
    this.panels = next;
    for (const listener of this.listeners) listener();
  }
}

/** Read as a panel is drawn: the chat's files import each other in a ring, so not all are there while this one loads. */
const chatContexts = () => [...PANEL_CONTEXTS, PageHostContext as unknown as Context<unknown>];

const LayerContext = createContext<PanelLayer | null>(null);

/** How wide the iPhone's own swipe back begins, from the screen's left edge, and how far it goes until it counts. */
const EDGE = 24;
const SWIPE_BACK_FROM = 60;

/**
 * Around a screen whose chats have Work panels; it draws them last, over everything in it. `onSwipeBack` while one back
 * is a panel's: the stack's own swipe back would go past it, so this one takes its place on the iPhone.
 */
export function WorkPanelHost({ onSwipeBack, children }: { onSwipeBack: (() => void) | null; children: ReactNode }) {
  const [layer] = useState(() => new PanelLayer());
  const pan = usePanGesture({
    runOnJS: true,
    enabled: Platform.OS === 'ios' && onSwipeBack !== null,
    hitSlop: { left: 0, width: EDGE },
    activeOffsetX: 12,
    failOffsetY: [-20, 20],
    maxPointers: 1,
    onDeactivate: ({ translationX, canceled }) => {
      if (!canceled && translationX >= SWIPE_BACK_FROM) onSwipeBack?.();
    },
  });
  return (
    <LayerContext.Provider value={layer}>
      <GestureDetector gesture={pan}>
        <View style={styles.host} collapsable={false}>
          <Behind layer={layer}>{children}</Behind>
          <Panels layer={layer} />
        </View>
      </GestureDetector>
    </LayerContext.Provider>
  );
}

/** The screen under the panels: a screen reader leaves it out while one covers it. */
function Behind({ layer, children }: { layer: PanelLayer; children: ReactNode }) {
  const covered = useSyncExternalStore(layer.subscribe, layer.covered);
  return (
    <View
      style={styles.host}
      accessibilityElementsHidden={covered}
      importantForAccessibility={covered ? 'no-hide-descendants' : 'auto'}
    >
      {children}
    </View>
  );
}

function Panels({ layer }: { layer: PanelLayer }) {
  const panels = useSyncExternalStore(layer.subscribe, layer.read);
  return [...panels].map(([key, { shown, view }]) => (
    // Out of sight it keeps its size, and with it the place its list is scrolled to.
    <View
      key={key}
      style={[StyleSheet.absoluteFill, shown ? null : styles.away]}
      pointerEvents={shown ? 'box-none' : 'none'}
      accessibilityElementsHidden={!shown}
      importantForAccessibility={shown ? 'auto' : 'no-hide-descendants'}
    >
      {view}
    </View>
  ));
}

/** Draws `children` over the screen (`WorkPanelHost`) with what this chat gives the views in it. */
export function InWorkPanelLayer({
  id,
  open,
  shown,
  children,
}: {
  id: string;
  open: boolean;
  /** Its chat is the one on screen. */
  shown: boolean;
  children: ReactElement;
}) {
  const layer = useContext(LayerContext);
  let view = (
    <ChatShownContext.Provider value={shown}>
      <ChatArtTopContext.Provider value={0}>{children}</ChatArtTopContext.Provider>
    </ChatShownContext.Provider>
  );
  for (const One of chatContexts()) view = <One.Provider value={use(One)}>{view}</One.Provider>;
  useLayoutEffect(() => layer?.set(id, { shown, open, view }));
  useLayoutEffect(() => () => layer?.set(id, null), [layer, id]);
  return null;
}

const styles = StyleSheet.create({ host: { flex: 1 }, away: { opacity: 0 } });
