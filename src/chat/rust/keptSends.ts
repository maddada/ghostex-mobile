/**
 * Messages this phone keeps for a computer that was away also go when their chat is not open.
 *
 * CDXC:RemoteMachines 2026-12-31 DECISION: user, asked whether the phone itself should keep a message sent while its
 * computer is offline: "Keep it on the phone". It is sent exactly once when the phone reaches that computer again; the
 * phone can only do so while Ghostex is open on it. The chat's core keeps and sends them (gx-chat-core
 * `session/computer.rs`, `settle_kept`), so a chat with such a message is opened here without a screen until it went.
 * `initKeptSends.ts` says when.
 */

/**
 * One chat's record of messages that are not delivered yet, as gx-chat-core `composer/unsend.rs` writes it. `unsent` is
 * a row of the chat, `goes` a message that was on its way when the chat was closed: both go by themselves.
 */
type KeptMessage = { id?: unknown; unsent?: { waits?: unknown } | null; goes?: unknown };

export type KeptChat = { projectId: string; sessionId: string; pageBox?: string };

export type KeptSendsHost = {
  /** The records of the chats whose key starts so, as `[key, record]`. */
  scan(prefix: string): Promise<[string, string][]>;
  read(key: string): Promise<string | null>;
  write(key: string, record: string): Promise<void>;
  /** A chat that is open sends its own. */
  isOpen(machineId: string, chat: KeptChat): boolean;
  /** Opens the chat without a screen; null when the phone has no such computer any more. */
  open(machineId: string, chat: KeptChat): (() => void) | null;
  /** Whether the phone reaches the computer. */
  isThere(machineId: string): boolean;
  pause(ms: number): Promise<void>;
  now(): number;
};

const CHECK_MS = 1_000;
/** A chat whose message does not get through is closed after this long; the next sign of the computer opens it again. */
const OPEN_MAX_MS = 120_000;

function messages(record: string | null): KeptMessage[] {
  if (record === null) return [];
  try {
    const parsed: unknown = JSON.parse(record);
    return Array.isArray(parsed) ? parsed.filter((entry) => typeof entry === 'object' && entry !== null) : [];
  } catch {
    return [];
  }
}

const waits = (message: KeptMessage): boolean => message.unsent?.waits === true || message.goes != null;

/** The chat a record belongs to, from its key (`storageKeyOf` in host.ts). */
export function chatOfKey(prefix: string, key: string): KeptChat | null {
  const [projectId, rest, ...more] = key.slice(prefix.length).split(':');
  if (!key.startsWith(prefix) || !projectId || !rest || more.length > 0) return null;
  const box = rest.indexOf('~');
  if (box < 0) return { projectId, sessionId: rest };
  return { projectId, sessionId: rest.slice(0, box), pageBox: rest.slice(box + 1) };
}

export function createKeptSends(host: KeptSendsHost) {
  const busy = new Set<string>();
  const again = new Set<string>();

  async function sendOne(machineId: string, key: string, chat: KeptChat, ids: ReadonlySet<unknown>): Promise<void> {
    const close = host.open(machineId, chat);
    if (close === null) return;
    try {
      const until = host.now() + OPEN_MAX_MS;
      while (host.now() < until && host.isThere(machineId)) {
        await host.pause(CHECK_MS);
        const left = messages(await host.read(key));
        // One that was refused is on the record as a row the person decides about.
        const owed = left.some((message) => ids.has(message.id) && (waits(message) || message.unsent == null));
        if (!owed) return;
      }
    } finally {
      close();
    }
  }

  /** The phone reaches this computer: what it keeps for it goes, one chat after the other. */
  async function send(machineId: string): Promise<void> {
    if (busy.has(machineId)) {
      again.add(machineId);
      return;
    }
    busy.add(machineId);
    try {
      do {
        again.delete(machineId);
        const prefix = `remote-${machineId}:`;
        for (const [key, record] of await host.scan(prefix)) {
          if (!host.isThere(machineId)) return;
          const ids = new Set(messages(record).filter(waits).map((message) => message.id));
          const chat = ids.size > 0 ? chatOfKey(prefix, key) : null;
          if (chat !== null && !host.isOpen(machineId, chat)) await sendOne(machineId, key, chat, ids);
        }
      } while (again.has(machineId));
    } catch {
      // The records can't be read now; the next sign of the computer looks again.
    } finally {
      busy.delete(machineId);
      again.delete(machineId);
    }
  }

  /**
   * This entry may be another computer now: nothing written for the one before goes to it by itself. A chat that is
   * open hears it from `sessionComputer` (computer.ts) and writes its own record.
   */
  async function leaveToPerson(machineId: string): Promise<void> {
    const prefix = `remote-${machineId}:`;
    for (const [key] of await host.scan(prefix)) {
      const chat = chatOfKey(prefix, key);
      if (chat === null || host.isOpen(machineId, chat)) continue;
      // As it is now: a chat that was open a moment ago may have written it since.
      const kept = messages(await host.read(key));
      if (!kept.some(waits) || host.isOpen(machineId, chat)) continue;
      for (const message of kept) {
        if (message.unsent) delete message.unsent.waits;
        delete message.goes;
      }
      await host.write(key, JSON.stringify(kept));
    }
  }

  return { send, leaveToPerson };
}
