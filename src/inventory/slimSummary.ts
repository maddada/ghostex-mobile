/**
 * Slim normalized summary codec for instant cold-launch display.
 *
 * Strips heavy or connection-scoped fields (inline base64 project/space/bot images,
 * Global Actions, extension panels, chat extensions, quick actions, recent projects,
 * agent launchers, session links, and notes) while keeping every field the Project and
 * Unified session lists need to paint immediately on boot before live SSH/WS connects.
 *
 * Kept free of React Native and Expo imports so it is directly benchmarkable under `bun`.
 */

import {
  NO_PROJECT_ICON,
  type GhostexMobileSummary,
  type GhostexProject,
  type GhostexSession,
  type GhostexSidebarSpaces,
} from '../contract/mobileSummary';

/**
 * 2 since 2026-12-26: a session is saved as what differs from `base` (`packSessions`). Version 1, every session whole,
 * is still read, so the list saved before the update opens after it.
 */
export const INVENTORY_CACHE_VERSION = 2;
/**
 * Skip persisting an abnormally huge summary rather than blocking flash I/O.
 *
 * CDXC:Sidebar 2026-12-26 WHY: this was 512 KiB of whole sessions, about 200 of them, and a computer over it had its
 * saved list deleted, so the people with the most sessions saw an empty list at every start. Packed, a session takes
 * about 550 characters instead of 2,450, and this holds over 7,000.
 */
export const MAX_SLIM_SUMMARY_BYTES = 4 * 1024 * 1024;
/** Ignore cached summaries older than 7 days (same bound as retained chat snapshots). */
export const INVENTORY_CACHE_MAX_AGE_MS = 7 * 86_400_000;

export type CachedMachineSummary = {
  machineId: string;
  savedAt: number;
  summary: GhostexMobileSummary;
};

type Fields = Record<string, unknown>;
/** The fields of `base` a packed session does not have at all. */
const ABSENT = '$absent';
/** How many sessions are looked at for the values most of them share. */
const BASE_SAMPLE = 64;

/** Each field's most common value among a sample of the sessions. */
function commonFields(sessions: readonly Fields[]): Fields {
  const step = Math.max(1, Math.floor(sessions.length / BASE_SAMPLE));
  const counts = new Map<string, Map<string, number>>();
  let sampled = 0;
  for (let index = 0; index < sessions.length; index += step) {
    sampled += 1;
    for (const [key, value] of Object.entries(sessions[index]!)) {
      if (value === undefined) continue;
      const values = counts.get(key) ?? new Map<string, number>();
      counts.set(key, values);
      const json = JSON.stringify(value);
      values.set(json, (values.get(json) ?? 0) + 1);
    }
  }
  const base: Fields = {};
  for (const [key, values] of counts) {
    let common = '';
    let count = 0;
    for (const [json, times] of values) {
      if (times > count) {
        common = json;
        count = times;
      }
    }
    if (count * 2 > sampled) base[key] = JSON.parse(common) as unknown;
  }
  return base;
}

/** The sessions as what differs from the fields most of them share, which is most of their size. */
function packSessions(sessions: readonly Fields[]): { base: Fields; packed: Fields[] } {
  const base = commonFields(sessions);
  const baseKeys = Object.keys(base);
  const baseJson = new Map(
    baseKeys.filter((key) => typeof base[key] === 'object').map((key) => [key, JSON.stringify(base[key])]),
  );
  const packed = sessions.map((session) => {
    const own: Fields = {};
    for (const key in session) {
      const value = session[key];
      if (value === undefined || value === base[key]) continue;
      if (typeof value === 'object' && baseJson.get(key) === JSON.stringify(value)) continue;
      own[key] = value;
    }
    const absent = baseKeys.filter((key) => session[key] === undefined);
    if (absent.length > 0) own[ABSENT] = absent;
    return own;
  });
  return { base, packed };
}

function unpackSessions(base: Fields, packed: readonly Fields[]): Fields[] {
  return packed.map((own) => {
    const session = { ...base, ...own };
    const absent = own[ABSENT];
    if (Array.isArray(absent)) {
      delete session[ABSENT];
      for (const key of absent) delete session[key as string];
    }
    return session;
  });
}

function slimProject(project: GhostexProject, keepIcon: boolean): GhostexProject {
  const icon =
    keepIcon
      ? project.icon
      : project.icon.imageDataUrl.length > 0 || project.icon.discoveredIconDataUrl.length > 0
      ? { ...project.icon, imageDataUrl: '', discoveredIconDataUrl: '' }
      : project.icon;
  const gbotsBot =
    project.gbotsBot !== undefined && project.gbotsBot.picture !== undefined
      ? { ...project.gbotsBot, picture: undefined }
      : project.gbotsBot;
  if (icon === project.icon && gbotsBot === project.gbotsBot) return project;
  return { ...project, icon, ...(gbotsBot !== undefined ? { gbotsBot } : {}) };
}

function slimSpaces(sidebarSpaces: GhostexSidebarSpaces): GhostexSidebarSpaces {
  let changed = false;
  const nextSpaces: GhostexSidebarSpaces['spaces'] = {};
  for (const [id, space] of Object.entries(sidebarSpaces.spaces)) {
    if (space.logo !== undefined && space.logo.length > 0) {
      changed = true;
      const { logo: _dropped, ...rest } = space;
      nextSpaces[id] = rest;
    } else {
      nextSpaces[id] = space;
    }
  }
  return changed ? { ...sidebarSpaces, spaces: nextSpaces } : sidebarSpaces;
}

function slimSession(session: GhostexSession): GhostexSession {
  const hasLinks = session.links !== undefined;
  const hasNote = session.sessionNote.length > 0;
  const hasTooltip = session.displayTitleTooltip.length > 0;
  const hasProgramLine = session.programStatusLine.length > 0;
  if (!hasLinks && !hasNote && !hasTooltip && !hasProgramLine) return session;
  const { links: _links, ...rest } = session;
  return {
    ...rest,
    sessionNote: '',
    displayTitleTooltip: '',
    programStatusLine: '',
  };
}

/**
 * Produces a slim `GhostexMobileSummary` safe to persist on disk and hydrate on cold launch.
 * Never retains Global Quick Actions (those require a live connection).
 * `tileProjectIds` are the projects whose icon a Space's tile draws (spaces/firstProjectIcon.ts): they keep it.
 */
export function slimSummaryForCache(
  summary: GhostexMobileSummary,
  tileProjectIds: ReadonlySet<string> = new Set(),
): GhostexMobileSummary {
  return {
    ...summary,
    sessions: summary.sessions.map(slimSession),
    projects: summary.projects.map((project) => slimProject(project, tileProjectIds.has(project.projectId))),
    recentProjects: [],
    agents: [],
    quickActionsByProject: {},
    globalQuickActions: [],
    globalQuickActionsSupported: false,
    projectCollectionsState: null,
    sidebarSpaces: slimSpaces(summary.sidebarSpaces),
    extensionPanels: null,
    chatExtensions: null,
    openPanes: undefined,
  };
}

/**
 * Encodes one machine's slim summary for disk, or returns null when it exceeds `MAX_SLIM_SUMMARY_BYTES`.
 */
export function encodeCachedSummary(
  machineId: string,
  summary: GhostexMobileSummary,
  savedAt: number,
  tileProjectIds?: ReadonlySet<string>,
): string | null {
  const slim = slimSummaryForCache(summary, tileProjectIds);
  const { base, packed } = packSessions(slim.sessions as unknown as Fields[]);
  const json = JSON.stringify({
    v: INVENTORY_CACHE_VERSION,
    machineId,
    savedAt,
    base,
    summary: { ...slim, sessions: packed },
  });
  if (json.length > MAX_SLIM_SUMMARY_BYTES) return null;
  return json;
}

/**
 * Decodes and validates a cached summary JSON string; returns null on version mismatch, corruption, or expiry.
 */
export function decodeCachedSummary(raw: string, nowMs: number): CachedMachineSummary | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return null;
    const record = parsed as Partial<CachedMachineSummary> & { v?: unknown; base?: unknown };
    if (record.v !== INVENTORY_CACHE_VERSION && record.v !== 1) return null;
    if (typeof record.machineId !== 'string' || record.machineId.length === 0) return null;
    if (typeof record.savedAt !== 'number' || !Number.isFinite(record.savedAt)) return null;
    if (nowMs - record.savedAt > INVENTORY_CACHE_MAX_AGE_MS) return null;
    const summary = record.summary;
    if (
      typeof summary !== 'object' ||
      summary === null ||
      !Array.isArray(summary.sessions) ||
      !Array.isArray(summary.projects)
    ) {
      return null;
    }
    const { base } = record;
    if (record.v !== 1 && (typeof base !== 'object' || base === null)) return null;
    return {
      machineId: record.machineId,
      savedAt: record.savedAt,
      summary: {
        ...summary,
        sessions:
          record.v === 1
            ? summary.sessions
            : (unpackSessions(base as Fields, summary.sessions as unknown as Fields[]) as unknown as GhostexSession[]),
        // The app version that saved it may not have had every icon field, and a row reads them all as it draws.
        projects: summary.projects.map((project) => ({ ...project, icon: { ...NO_PROJECT_ICON, ...project.icon } })),
        globalQuickActions: [],
        globalQuickActionsSupported: false,
      },
    };
  } catch {
    return null;
  }
}
