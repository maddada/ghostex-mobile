/**
 * Where a computer's gxserver is: the chat link (`machine-link.ts`) and the link opener
 * (`webPreview/machineLinks.ts`) reach it the way the desktop's remote chats reach a computer
 * through their tunnel.
 *
 * The computer tells its port and bearer token over SSH (`ghostex server endpoint`), and the phone
 * forwards its loopback to that port through the SSH session it already holds (the Web Preview's
 * `startPortForward`).
 *
 * Once known, the endpoint port/capabilities/version are cached (in memory across reconnects, and
 * non-secret metadata persisted to AsyncStorage across launches) so reconnects and paired cold
 * launches can fast-path directly to `startPortForward(cachedPort)` + authenticated
 * `GET /api/health/server` without spawning a remote shell/PowerShell + `ghostex server endpoint`.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

import { GhostexNative } from '../../../modules/ghostex-native/src';
import { execRemoteCommand } from '../../remote/commands';
import { lastJsonObjectLine } from '../../remote/loginText';
import { ensureConnected } from '../../inventory/client';
import { gxserverPort, gxserverPortFailed, isDirectPort, leaveToSsh } from '../../remote/gxserverPort';
import { onListFirstEnded } from '../../remote/listFirst';
import { linkProgressAt } from '../../remote/linkActivity';
import { getDeviceApiToken, type MachineConnectionTarget } from '../../machines/credentials';
import { netLinkFlag, netLinkParam } from '../../netlog/netLink';
import { netSpan, timed } from '../../netlog/netlog';
import { freshDeviceToken } from '../../machines/deviceToken';
import { onPairingChanged } from '../../machines/pairingEpoch';
import { onPhonePaired } from '../../machines/phonePaired';
import { noteGxserverVersion } from '../../remote/connectionTrace';
import { readStartupKey } from '../../app/startupStorage';

export const ENDPOINT_TIMEOUT_MS = 20_000;
const FAST_PATH_PROBE_TIMEOUT_MS = 3_000;
/** The waits for a kept endpoint's confirmation: on a slow link it shares the way with the list and the open chat. */
const CONFIRM_TIMEOUTS_MS = [5_000, 10_000];
/**
 * How long a port straight through the Easy Connect tunnel (remote/gxserverPort.ts) may stay silent once SSH is up
 * beside it. A port the computer does not serve there (its gxserver moved) is never refused, only never answered.
 */
const SILENT_DIRECT_MS = 4_000;
/** How long a port straight through the tunnel may be read from while SSH has not checked the computer (`gxserverPort`). */
const SSH_CHECK_MS = 5_000;
const PROTOCOL_VERSION = 1;
const PROTOCOL_HEADER = 'x-gxserver-protocol-version';
const ENDPOINT_CACHE_STORAGE_KEY = 'serverEndpoint.cache.v1';

/**
 * The address the computer's end of the forward dials: gxserver binds `127.0.0.1` only, as the
 * desktop's tunnels (`server/src/ghostex_cli/rpc.rs`) know. The forward's default `localhost` broke
 * every request to a Windows computer (CDXC:Mobile 2026-10-09 in `GhostexSshConnection.kt`).
 */
export const GXSERVER_FORWARD_HOST = '127.0.0.1';

/** Non-secret endpoint metadata persisted per machine so cold launches can verify & fast-path cached ports. */
type CachedEndpointMeta = {
  port: number;
  protocolVersion: number;
  capabilities: string[];
  version?: string;
  buildIdentity?: string;
};

type InMemoryEndpoint = CachedEndpointMeta & {
  authToken: string;
};

/** The gxserver port each computer last reported, whoever asked (the chat link, a link opener). */
const reportedPorts = new Map<string, number>();
/** Full last-known endpoint per machine in memory (survives transient SSH reconnects). */
const inMemoryEndpoints = new Map<string, InMemoryEndpoint>();
/** Machines forgotten via `forgetCachedServerEndpoint` before persisted hydration settled. */
const forgottenEndpointIds = new Set<string>();
const endpointForgetGen = new Map<string, number>();
let persistedMetaLoaded: Promise<void> | null = null;
let persistedMeta: Record<string, CachedEndpointMeta> = {};

function isValidCachedMeta(value: unknown): value is CachedEndpointMeta {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.port === 'number' &&
    Number.isInteger(record.port) &&
    record.port > 0 &&
    record.port <= 65535 &&
    typeof record.protocolVersion === 'number' &&
    Array.isArray(record.capabilities) &&
    record.capabilities.every((entry) => typeof entry === 'string') &&
    (record.version === undefined || typeof record.version === 'string') &&
    (record.buildIdentity === undefined || typeof record.buildIdentity === 'string')
  );
}

function loadPersistedEndpointMeta(): Promise<void> {
  persistedMetaLoaded ??= readStartupKey(ENDPOINT_CACHE_STORAGE_KEY)
    .then((raw) => {
      if (raw === null) return;
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed !== 'object' || parsed === null) return;
      let pruned = false;
      for (const [id, entry] of Object.entries(parsed as Record<string, unknown>)) {
        if (forgottenEndpointIds.has(id)) {
          pruned = true;
          continue;
        }
        if (isValidCachedMeta(entry)) {
          if (!(id in persistedMeta)) persistedMeta[id] = entry;
          if (!reportedPorts.has(id)) reportedPorts.set(id, entry.port);
        }
      }
      if (pruned) savePersistedEndpointMeta();
    })
    .catch(() => undefined);
  return persistedMetaLoaded;
}

function savePersistedEndpointMeta(): void {
  void AsyncStorage.setItem(ENDPOINT_CACHE_STORAGE_KEY, JSON.stringify(persistedMeta)).catch(() => undefined);
}

/** Hydrates persisted non-secret endpoint metadata ahead of first connect (best-effort). */
export function hydrateServerEndpointCache(): Promise<void> {
  return loadPersistedEndpointMeta();
}

/** Drops cached endpoint port/token/capabilities for a machine (re-paired, 401 token refused, port moved). */
export function forgetCachedServerEndpoint(machineId: string): void {
  forgottenEndpointIds.add(machineId);
  endpointForgetGen.set(machineId, (endpointForgetGen.get(machineId) ?? 0) + 1);
  reportedPorts.delete(machineId);
  inMemoryEndpoints.delete(machineId);
  if (machineId in persistedMeta) {
    delete persistedMeta[machineId];
    savePersistedEndpointMeta();
  }
}

onPairingChanged((machineId) => {
  forgetCachedServerEndpoint(machineId);
});

onPhonePaired((machineId) => {
  forgetCachedServerEndpoint(machineId);
});

/**
 * Records the live gxserver version/build identity observed over an already-authenticated forward so
 * future cold launches can safely verify cached capabilities against the running daemon.
 */
export function noteServerEndpointIdentity(
  machineId: string,
  port: number,
  version: string,
  buildIdentity?: string,
): void {
  const mem = inMemoryEndpoints.get(machineId);
  if (mem !== undefined && mem.port === port) {
    mem.version = version;
    if (buildIdentity !== undefined) mem.buildIdentity = buildIdentity;
  }
  const saved = persistedMeta[machineId];
  if (saved !== undefined && saved.port === port) {
    if (saved.version === version && saved.buildIdentity === buildIdentity) return;
    persistedMeta[machineId] = {
      ...saved,
      version,
      ...(buildIdentity !== undefined ? { buildIdentity } : {}),
    };
    savePersistedEndpointMeta();
  }
}

/**
 * The port the computer's gxserver listens on, when any handshake (or cached metadata) has learned it. A
 * loopback link to that port is gxserver's own (an agent's `ghostex show` page), which opens through
 * the `127.0.0.1` forward the chat already holds rather than a Web preview forward of its own.
 */
export function knownGxserverPort(machineId: string): number | null {
  return reportedPorts.get(machineId) ?? null;
}

/** What the computer's gxserver could do when this phone last heard from it; empty when it never did. */
export function knownCapabilities(machineId: string): readonly string[] {
  return (inMemoryEndpoints.get(machineId) ?? persistedMeta[machineId])?.capabilities ?? [];
}

/**
 * What `ghostex server endpoint` answered: the daemon's port, token and wire protocol; a computer
 * whose Ghostex predates the verb; or a verb that ran but found no daemon to describe.
 */
export type ServerEndpointAnswer =
  | { kind: 'endpoint'; port: number; authToken: string; protocolVersion: number | null; capabilities: string[] }
  | { kind: 'unsupported'; message: string }
  | { kind: 'failed'; message: string };

export type FastPathEndpointResult = Extract<ServerEndpointAnswer, { kind: 'endpoint' }> & {
  localPort: number;
  /** Whether gxserver confirmed all of it; false: ask the computer again (`readServerEndpoint`). Never rejects. */
  confirmed: Promise<boolean>;
};

/**
 * Probes `GET /api/health/server` over `localPort` with `authToken` to confirm gxserver identity,
 * protocol version, port, token validity, and daemon version/build identity in one local HTTP hop.
 */
export async function probeServerHealth(
  localPort: number,
  authToken: string,
  timeoutMs = FAST_PATH_PROBE_TIMEOUT_MS,
  netLink = '',
): Promise<{
  status: number;
  port: number | null;
  protocolVersion: number | null;
  version: string | null;
  buildIdentity: string | null;
} | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`http://127.0.0.1:${localPort}/api/health/server${netLink && `?${netLink}`}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${authToken}`,
        [PROTOCOL_HEADER]: String(PROTOCOL_VERSION),
      },
      signal: controller.signal,
    });
    if (response.status !== 200) {
      return { status: response.status, port: null, protocolVersion: null, version: null, buildIdentity: null };
    }
    const body = (await response.json()) as Record<string, unknown> | null;
    if (typeof body !== 'object' || body === null || body.ok !== true || body.product !== 'gxserver') {
      return null;
    }
    return {
      status: 200,
      port: typeof body.port === 'number' ? body.port : null,
      protocolVersion: typeof body.protocolVersion === 'number' ? body.protocolVersion : null,
      version: typeof body.version === 'string' && body.version.length > 0 ? body.version : null,
      buildIdentity: typeof body.buildIdentity === 'string' && body.buildIdentity.length > 0 ? body.buildIdentity : null,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fast-path endpoint handshake when `gxserverPort` & token are already known (in memory after a
 * reconnect, or persisted metadata + device API token on cold launch). Starts the SSH port forward
 * directly and skips the `probeEnvironment` and `ghostex server endpoint` remote shell spawns.
 *
 * CDXC:RemoteMachines 2026-12-27 WHY: the answer is given as soon as the forward is there, and one authenticated
 * `GET /api/health/server` confirms it (`confirmed`) while the caller's sockets already open: waiting for it first cost
 * every start two more round trips before the session list was even asked for. The sockets carry the same token to the
 * same port as that request, and only ask: whatever the person wrote or changed waits for `confirmed` (machine-link.ts).
 *
 * Returns `null` on a missing cache so the caller transparently falls back to `readServerEndpoint(machine)`.
 * Rethrows `E_FORWARDING_PROHIBITED`.
 */
export async function tryFastPathServerEndpoint(
  machine: MachineConnectionTarget,
): Promise<FastPathEndpointResult | null> {
  const span = netSpan(machine.id, 'link.endpoint', { cached: true });
  try {
    const found = await fastPathServerEndpoint(machine);
    span.end('ok', { found: found !== null });
    return found;
  } catch (error) {
    span.end('failed');
    throw error;
  }
}

async function fastPathServerEndpoint(machine: MachineConnectionTarget): Promise<FastPathEndpointResult | null> {
  const startGen = endpointForgetGen.get(machine.id) ?? 0;
  await loadPersistedEndpointMeta();
  if ((endpointForgetGen.get(machine.id) ?? 0) !== startGen) return null;
  const mem = inMemoryEndpoints.get(machine.id);
  const persisted = persistedMeta[machine.id];
  const cached = mem ?? persisted;
  if (cached === undefined || cached.protocolVersion !== PROTOCOL_VERSION) return null;

  // Cold launch (persisted only) requires a recorded server version so a daemon upgrade always refreshes capabilities.
  if (mem === undefined && cached.version === undefined) return null;

  const storedDeviceToken = await getDeviceApiToken(machine.id);
  const candidateToken = storedDeviceToken ?? mem?.authToken ?? null;
  if (candidateToken === null || candidateToken.length === 0) return null;

  const connecting = ensureConnected(machine);
  let unconnected = false;
  connecting.catch(() => (unconnected = true));
  let localPort: number;
  try {
    localPort = await gxserverPort(machine, cached.port, connecting);
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    // Not connected: asking the computer for its endpoint instead would only dial it once more.
    if (unconnected || code === 'E_FORWARDING_PROHIBITED') throw error;
    return null;
  }

  const authToken = storedDeviceToken
    ? ((await freshDeviceToken(machine.id, async () => {
        // A new token comes only from a computer SSH has checked.
        await connecting;
        return localPort;
      })) ?? storedDeviceToken)
    : candidateToken;
  if (unconnected) await connecting;

  if ((endpointForgetGen.get(machine.id) ?? 0) !== startGen) return null;
  reportedPorts.set(machine.id, cached.port);
  return {
    kind: 'endpoint',
    port: cached.port,
    authToken,
    protocolVersion: PROTOCOL_VERSION,
    capabilities: [...cached.capabilities],
    localPort,
    confirmed: Promise.race([
      confirmEndpoint(machine.id, cached, authToken, localPort, startGen, connecting),
      uncheckedBySsh(machine.id, connecting),
    ]),
  };
}

/**
 * False once SSH failed to check the computer, took too long to, or may no longer be waited for (`endListFirst`); never
 * settles when it checked it in time.
 */
function uncheckedBySsh(machineId: string, connecting: Promise<void>): Promise<false> {
  return new Promise((resolve) => {
    const stop = (): void => {
      clearTimeout(timer);
      forget();
    };
    const giveUp = (): void => {
      stop();
      leaveToSsh(machineId);
      resolve(false);
    };
    const timer = setTimeout(giveUp, SSH_CHECK_MS);
    const forget = onListFirstEnded((ended) => {
      if (ended === machineId) giveUp();
    });
    connecting.then(stop, giveUp);
  });
}

/** Whether SSH checked the computer, and its gxserver is the one `cached` describes and takes `authToken`. */
async function confirmEndpoint(
  machineId: string,
  cached: CachedEndpointMeta,
  authToken: string,
  localPort: number,
  startGen: number,
  connecting: Promise<void>,
): Promise<boolean> {
  let health: Awaited<ReturnType<typeof probeServerHealth>> = null;
  const silent = new Promise<null>((resolve) => {
    if (!isDirectPort(machineId, localPort)) return;
    connecting.then(
      () => {
        const since = Date.now();
        // A list or a chat still arriving shares the way with the answer: that link is slow, not silent.
        const check = () =>
          linkProgressAt(machineId) > since && Date.now() - linkProgressAt(machineId) < SILENT_DIRECT_MS
            ? setTimeout(check, SILENT_DIRECT_MS)
            : resolve(null);
        setTimeout(check, SILENT_DIRECT_MS);
      },
      () => undefined,
    );
  });
  for (const timeoutMs of CONFIRM_TIMEOUTS_MS) {
    health ??= await timed(machineId, 'link.confirm', () =>
      Promise.race([
        probeServerHealth(localPort, authToken, timeoutMs, netLinkParam(machineId, 'confirm', cached.capabilities)),
        silent,
      ]),
    );
  }
  if (health === null) gxserverPortFailed(machineId, localPort);
  try {
    await connecting;
  } catch {
    return false;
  }
  if ((endpointForgetGen.get(machineId) ?? 0) !== startGen) return false;
  // Token rotated or revoked; the in-memory one goes so the next handshake reads the fresh one.
  if (health?.status === 401) inMemoryEndpoints.delete(machineId);
  if (health === null || health.status !== 200) return false;
  if (health.protocolVersion !== PROTOCOL_VERSION || health.port !== cached.port) return false;
  // Another gxserver version than the one whose capabilities were cached.
  if (cached.version !== undefined && health.version !== cached.version) return false;
  const buildIdentity = health.buildIdentity ?? cached.buildIdentity;
  if (cached.buildIdentity !== undefined && buildIdentity !== cached.buildIdentity) return false;
  if (health.version !== null) {
    noteGxserverVersion(machineId, health.version);
    noteServerEndpointIdentity(machineId, cached.port, health.version, health.buildIdentity ?? undefined);
  }
  const version = health.version ?? cached.version;
  inMemoryEndpoints.set(machineId, {
    port: cached.port,
    authToken,
    protocolVersion: PROTOCOL_VERSION,
    capabilities: [...cached.capabilities],
    ...(version !== undefined ? { version } : {}),
    ...(buildIdentity !== undefined ? { buildIdentity } : {}),
  });
  return true;
}

/**
 * Asks the computer where its gxserver is, over one SSH exec. Throws only when SSH itself fails;
 * the phone's chat link (`machine-link.ts`) uses the answer as its handshake.
 */
export function readServerEndpoint(machine: MachineConnectionTarget): Promise<ServerEndpointAnswer> {
  return timed(machine.id, 'link.endpoint', () => askServerEndpoint(machine), { cached: false });
}

async function askServerEndpoint(machine: MachineConnectionTarget): Promise<ServerEndpointAnswer> {
  const startGen = endpointForgetGen.get(machine.id) ?? 0;
  await ensureConnected(machine);
  /*
  CDXC:RemotePairing 2026-10-25 DECISION:
  User (security audit, Q4 "per-device tokens and a tunnel allow-list"): a phone paired through Easy
  Connect calls gxserver with its own token from `/api/pairDevice` and asks for the endpoint with
  `--no-token`, so the computer's main token never reaches it and removing the phone from Paired
  devices cuts it off. A computer whose Ghostex predates the flag ignores it and still prints its
  token, which this then leaves unused. Machines without a device token keep using the main token.
  */
  const storedDeviceToken = await getDeviceApiToken(machine.id);
  const command = storedDeviceToken ? 'ghostex server endpoint --no-token' : 'ghostex server endpoint';
  const asked = `${command}${netLinkFlag(machine.id)}`;
  const exec = await execRemoteCommand(machine.id, asked, ENDPOINT_TIMEOUT_MS, 'handshake');
  const answer = lastJsonObjectLine(exec.stdout);
  const port = typeof answer?.port === 'number' ? answer.port : null;
  // A pairing v2 token is renewed with the device key before it lapses (`deviceToken.ts`).
  const deviceToken =
    storedDeviceToken && port !== null
      ? await freshDeviceToken(machine.id, () => gxserverPort(machine, port))
      : storedDeviceToken;
  const authToken = deviceToken ?? (typeof answer?.authToken === 'string' ? answer.authToken : null);
  if (port !== null && authToken !== null) {
    const protocolVersion = typeof answer?.protocolVersion === 'number' ? answer.protocolVersion : null;
    // Older daemons print no list; they promise nothing beyond the port and token.
    const capabilities = Array.isArray(answer?.capabilities)
      ? answer.capabilities.filter((entry): entry is string => typeof entry === 'string')
      : [];
    const stillCurrent = (endpointForgetGen.get(machine.id) ?? 0) === startGen;
    if (stillCurrent) {
      reportedPorts.set(machine.id, port);
      if (protocolVersion === PROTOCOL_VERSION) {
        inMemoryEndpoints.set(machine.id, { port, authToken, protocolVersion, capabilities });
        await loadPersistedEndpointMeta();
        if ((endpointForgetGen.get(machine.id) ?? 0) === startGen) {
          forgottenEndpointIds.delete(machine.id);
          persistedMeta[machine.id] = { port, protocolVersion, capabilities };
          savePersistedEndpointMeta();
        }
      }
    }
    return { kind: 'endpoint', port, authToken, protocolVersion, capabilities };
  }
  const detail = `${exec.stderr}`.trim() || `${exec.stdout}`.trim();
  if (/Unknown gxserver command: endpoint|Unknown command/u.test(detail)) {
    return {
      kind: 'unsupported',
      message: 'The computer runs an older Ghostex without `ghostex server endpoint`; update it.',
    };
  }
  return {
    kind: 'failed',
    message: `Could not read the computer's gxserver endpoint${detail ? `: ${detail.slice(0, 200)}` : '.'}`,
  };
}
