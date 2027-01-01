/**
 * What a computer says about the apps outside Ghostex that may use it (`/api/outsideApps`), read so that a newer
 * computer's extra fields never break the page. No calls here: settings/outsideApps.ts makes them.
 * SEE-ALSO: server/src/outside_apps/service.rs (`read`) in the Ghostex repo.
 */

/** What an app may do: only look, also send messages, also start chats. */
export type AppLevel = 'look' | 'send' | 'start';
export const APP_LEVELS: readonly AppLevel[] = ['look', 'send', 'start'];

/** Every project, or the ids of the picked ones. */
export type AppProjects = 'all' | readonly string[];

/** What is picked on the user's other computers, by computer. */
export type Elsewhere = Readonly<Record<string, AppProjects>>;

/** Another computer an app can be given: its projects, or why there are none now. */
export type OtherComputer = { id: string; name: string; projects: PickableProject[]; why: string | null };

/** An app that comes over another computer of the user, seen on this one. */
export type Visitor = {
  computerId: string;
  computer: string;
  appId: string;
  name: string;
  kind: string | null;
  level: AppLevel;
  stopped: boolean;
  lastUsedAtMs: number | null;
};

export type OutsideApp = {
  id: string;
  name: string;
  /** The app's tile (`claude`), or null for one Ghostex has none for. */
  kind: string | null;
  level: AppLevel;
  projects: AppProjects;
  elsewhere: Elsewhere;
  /** The names of the computers in `elsewhere`. */
  computers: { id: string; name: string }[];
  enabled: boolean;
  signedIn: boolean;
  connectedAtMs: number;
  lastUsedAtMs: number | null;
};

/** How an app takes the address: a page to open, something to copy, or commands. */
export type AppHandoff = {
  kind: string;
  link: string | null;
  copy: string | null;
  commands: string[];
};

export type AppKind = {
  id: string;
  name: string;
  steps: string[];
  note: string | null;
  handoff: AppHandoff | null;
};

export type PickableProject = { id: string; name: string };

export type OutsideAppsState = {
  on: boolean;
  own: boolean;
  ownAddress: string;
  ownPort: number;
  url: string;
  opening: boolean;
  problem: string | null;
  addressLost: boolean;
  apps: OutsideApp[];
  /** Connected by a newer Ghostex: they can only be removed here. */
  fromNewer: { id: string; name: string }[];
  visitors: Visitor[];
  kinds: AppKind[];
  /** Null in the answers that don't carry them. */
  projects: PickableProject[] | null;
  /** Closed now, but the computer couldn't save it. */
  notSaved: string | null;
  windowId: string | null;
  letsInAgain: string[];
};

/** Who asks to come in, once the characters were right. */
export type AskingApp = { name: string; returnHost: string; unusualHost: boolean };

type JsonRecord = Record<string, unknown>;

function record(value: unknown): JsonRecord | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as JsonRecord) : null;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function textOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function list(value: unknown): JsonRecord[] {
  return Array.isArray(value) ? value.map(record).filter((entry): entry is JsonRecord => entry !== null) : [];
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : [];
}

function number(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

/** Only a page on the web is ever opened. */
function webLink(value: unknown): string | null {
  const link = text(value);
  return link.startsWith('https://') ? link : null;
}

function named(value: unknown): { id: string; name: string }[] {
  return list(value)
    .map((entry) => ({ id: text(entry.id), name: text(entry.name) || text(entry.id) }))
    .filter((entry) => entry.id.length > 0);
}

const projectsOf = (value: unknown): AppProjects => (value === 'all' ? 'all' : strings(value));

/** The answer to `computers`. */
export function parseOtherComputers(value: unknown): OtherComputer[] {
  return list(record(value)?.computers)
    .map((entry) => ({
      id: text(entry.id),
      name: text(entry.name) || text(entry.id),
      projects: named(entry.projects),
      why: textOrNull(entry.why),
    }))
    .filter((entry) => entry.id.length > 0);
}

/** `elsewhere` as the computer takes it: one without a project is left out. */
export function elsewhereParams(elsewhere: Elsewhere): { id: string; projects: AppProjects }[] {
  return Object.entries(elsewhere)
    .filter(([, projects]) => projects.length > 0)
    .map(([id, projects]) => ({ id, projects }));
}

function parseHandoff(value: unknown): AppHandoff | null {
  const handoff = record(value);
  if (handoff === null) return null;
  return {
    kind: text(handoff.kind),
    link: webLink(handoff.link),
    copy: textOrNull(handoff.copy),
    commands: strings(handoff.commands),
  };
}

export function parseOutsideApps(value: unknown): OutsideAppsState | null {
  const state = record(value);
  if (state === null || !Array.isArray(state.apps)) return null;
  return {
    on: state.on === true,
    own: state.way === 'own',
    ownAddress: text(state.ownAddress),
    ownPort: number(state.ownPort),
    url: text(state.url),
    opening: state.opening === true,
    problem: textOrNull(state.problem),
    addressLost: state.addressLost === true,
    apps: list(state.apps)
      .map((app) => ({
        id: text(app.id),
        name: text(app.name),
        kind: textOrNull(app.kind),
        level: APP_LEVELS.find((level) => level === app.level) ?? 'look',
        projects: projectsOf(app.projects),
        elsewhere: Object.fromEntries(list(app.computers).map((there) => [text(there.id), projectsOf(there.projects)])),
        computers: named(app.computers),
        enabled: app.enabled === true,
        signedIn: app.signedIn === true,
        connectedAtMs: number(app.connectedAtMs),
        lastUsedAtMs: number(app.lastUsedAtMs) > 0 ? number(app.lastUsedAtMs) : null,
      }))
      .filter((app) => app.id.length > 0),
    fromNewer: named(state.fromNewer),
    visitors: list(state.visitors)
      .map((visitor) => ({
        computerId: text(visitor.computerId),
        computer: text(visitor.computer),
        appId: text(visitor.appId),
        name: text(visitor.name),
        kind: textOrNull(visitor.kind),
        level: APP_LEVELS.find((level) => level === visitor.level) ?? 'look',
        stopped: visitor.stopped === true,
        lastUsedAtMs: number(visitor.lastUsedAtMs) > 0 ? number(visitor.lastUsedAtMs) : null,
      }))
      .filter((visitor) => visitor.computerId.length > 0 && visitor.appId.length > 0),
    kinds: list(state.kinds)
      .map((kind) => ({
        id: text(kind.id),
        name: text(kind.name),
        steps: strings(kind.steps),
        note: textOrNull(kind.note),
        handoff: parseHandoff(kind.handoff),
      }))
      .filter((kind) => kind.id.length > 0),
    projects: Array.isArray(state.projects) ? named(state.projects) : null,
    notSaved: textOrNull(state.notSaved),
    windowId: textOrNull(state.windowId),
    letsInAgain: strings(state.letsInAgain),
  };
}

export function parseAskingApp(value: unknown): AskingApp | null {
  const asked = record(value);
  if (asked === null) return null;
  return {
    name: text(asked.name),
    returnHost: text(asked.returnHost),
    // Anything but a clear no is worth the warning.
    unusualHost: asked.unusualHost !== false,
  };
}

export const CODE_LENGTH = 6;

/** The characters of a sign-in page's code in what was typed or pasted. */
export function codeOf(typed: string): string {
  return typed
    .replace(/[^A-Za-z0-9]/g, '')
    .toUpperCase()
    .slice(0, CODE_LENGTH);
}

/** The app that wasn't there `before`: connecting the same app again gives it a new time. */
export function newApp(before: readonly OutsideApp[], now: readonly OutsideApp[]): OutsideApp | null {
  const known = new Set(before.map((app) => `${app.id} ${app.connectedAtMs}`));
  return now.find((app) => !known.has(`${app.id} ${app.connectedAtMs}`)) ?? null;
}
