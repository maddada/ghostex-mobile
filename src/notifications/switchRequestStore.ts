/**
 * Active agent switch-request toast (`Q4705`-`Q4711`).
 *
 * When an agent session on a connected computer asks Ghostex to switch views (`switchRequest` on
 * `/api/events?stream=notifications`), the phone shows a clickable toast instead of navigating
 * automatically. Latest request wins in place and auto-dismisses after 8 seconds. Always shown
 * regardless of Do Not Disturb / Quiet mode.
 */
import { create } from 'zustand';

export const SWITCH_REQUEST_DURATION_MS = 8_000;
/** What is left of its time at least once a finger lets it go. */
const LEAST_LEFT_MS = 1_500;

export type SwitchRequest = {
  id: string;
  action: string;
  title: string;
  subtitle?: string;
  primaryLabel: string;
  icon?: string;
  requesterTitle?: string;
  projectId?: string;
  sessionId?: string;
  externalUrl?: string;
  /** `openPage`: the page of the app the agent wants to show (`APP_PAGES` in gx-core's renderer_commands). */
  page?: string;
  /** Page opens: the computer's "Agents open pages in" is My default browser (the toast's External browser switch, #762). */
  externalBrowser?: boolean;
  createdAt?: string;
};

export type ActiveSwitchRequest = {
  machineId: string;
  request: SwitchRequest;
  /** When its time began; moved on by as long as a finger held it. */
  receivedAt: number;
  /** A finger holds it: its time stands still since then. */
  heldAt?: number;
};

type SwitchRequestState = {
  active: ActiveSwitchRequest | null;
};

export const useSwitchRequestStore = create<SwitchRequestState>(() => ({ active: null }));

let dismissTimer: ReturnType<typeof setTimeout> | null = null;

function clearDismissTimer(): void {
  if (dismissTimer !== null) {
    clearTimeout(dismissTimer);
    dismissTimer = null;
  }
}

function pageOf(payload: unknown): string | undefined {
  const page = (payload as { page?: unknown } | null | undefined)?.page;
  return typeof page === 'string' ? page : undefined;
}

function parseSwitchRequest(value: unknown): SwitchRequest | null {
  if (typeof value !== 'object' || value === null) return null;
  const raw = value as Record<string, unknown>;
  const id = typeof raw.id === 'string' && raw.id.trim().length > 0 ? raw.id.trim() : null;
  const action =
    typeof raw.action === 'string' && raw.action.trim().length > 0 ? raw.action.trim() : null;
  const title =
    typeof raw.title === 'string' && raw.title.trim().length > 0 ? raw.title.trim() : null;
  if (id === null || action === null || title === null) return null;
  const optStr = (key: string): string | undefined => {
    const val = raw[key];
    return typeof val === 'string' && val.trim().length > 0 ? val.trim() : undefined;
  };
  return {
    id,
    action,
    title,
    subtitle: optStr('subtitle'),
    primaryLabel: optStr('primaryLabel') ?? 'Switch',
    icon: optStr('icon'),
    requesterTitle: optStr('requesterTitle'),
    projectId: optStr('projectId'),
    sessionId: optStr('sessionId'),
    externalUrl: optStr('externalUrl'),
    page: pageOf(raw.payload),
    externalBrowser: raw.externalBrowser === true ? true : undefined,
    createdAt: optStr('createdAt'),
  };
}

/** Handles a `switchRequest` frame from `machineId`'s notification socket (latest wins). */
export function noteSwitchRequestFrame(machineId: string, frame: { request?: unknown }): void {
  const request = parseSwitchRequest(frame.request);
  if (request === null) return;
  show({ machineId, request, receivedAt: Date.now() });
}

/** Shows `active` until its time is over. */
function show(active: ActiveSwitchRequest): void {
  clearDismissTimer();
  useSwitchRequestStore.setState({ active });
  dismissTimer = setTimeout(
    () => {
      dismissTimer = null;
      const current = useSwitchRequestStore.getState().active;
      if (current?.request.id === active.request.id && current.receivedAt === active.receivedAt) {
        useSwitchRequestStore.setState({ active: null });
      }
    },
    Math.max(0, active.receivedAt + SWITCH_REQUEST_DURATION_MS - Date.now()),
  );
}

/** A finger took the notice, or let it go again: it never runs out under a finger. */
export function holdSwitchRequest(requestId: string, held: boolean): void {
  const active = useSwitchRequestStore.getState().active;
  if (active === null || active.request.id !== requestId || held === (active.heldAt !== undefined)) return;
  if (held) {
    clearDismissTimer();
    useSwitchRequestStore.setState({ active: { ...active, heldAt: Date.now() } });
    return;
  }
  const { heldAt = Date.now(), ...rest } = active;
  const now = Date.now();
  const left = Math.max(LEAST_LEFT_MS, rest.receivedAt + SWITCH_REQUEST_DURATION_MS - heldAt);
  show({ ...rest, receivedAt: now + left - SWITCH_REQUEST_DURATION_MS });
}

/** Dismisses the currently visible switch-request toast. */
export function dismissSwitchRequest(requestId?: string): void {
  const current = useSwitchRequestStore.getState().active;
  if (current === null) return;
  if (requestId !== undefined && current.request.id !== requestId) return;
  clearDismissTimer();
  useSwitchRequestStore.setState({ active: null });
}
