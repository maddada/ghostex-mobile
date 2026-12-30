/**
 * The phone's connection timings on disk until each computer has confirmed its own: small files of one record per line,
 * so a killed app loses at most the last moments, and the oldest file goes when they pass `MAX_BYTES` together.
 */
import type { NetRecord } from './netlog';

/** What the store needs of the phone's file system. */
export type NetlogFolder = {
  /** Names of the files there. */
  list(): string[];
  read(name: string): string;
  append(name: string, text: string): void;
  replace(name: string, text: string): void;
  remove(name: string): void;
  size(name: string): number;
};

/** What stays the same for one start of the app; numbers and short words, as the computer keeps no more. */
export type NetRun = { id: string } & Record<string, string | number | boolean>;
export type SentRecord = Omit<NetRecord, 'machineId'> & { here: boolean };
export type Batch = { run: NetRun; records: SentRecord[]; upTo: number };

const PART_BYTES = 256 * 1024;
const MAX_BYTES = 6 * 1024 * 1024;
/** Per hand-in: well under the computer's limit, and short on a slow link. */
const MAX_BATCH = 400;
const SENT = 'sent.json';

export class NetlogStore {
  private part = 0;
  private partBytes = 0;
  /** The newest record each computer confirmed, by computer and run. */
  private readonly sent: Record<string, Record<string, number>>;

  constructor(
    private readonly folder: NetlogFolder,
    private readonly run: NetRun,
  ) {
    this.sent = this.readSent();
  }

  private readSent(): Record<string, Record<string, number>> {
    try {
      const kept: unknown = JSON.parse(this.folder.read(SENT));
      return typeof kept === 'object' && kept !== null ? (kept as Record<string, Record<string, number>>) : {};
    } catch {
      return {};
    }
  }

  /** `<run>.<part>.jsonl`, oldest first: a run's id starts with the time it began. */
  private parts(): { name: string; run: string }[] {
    return this.folder
      .list()
      .filter((name) => name.endsWith('.jsonl'))
      .sort()
      .map((name) => ({ name, run: name.slice(0, name.indexOf('.')) }));
  }

  add(records: readonly NetRecord[]): void {
    if (records.length === 0) return;
    if (this.partBytes > PART_BYTES) {
      this.part += 1;
      this.partBytes = 0;
    }
    const name = `${this.run.id}.${String(this.part).padStart(4, '0')}.jsonl`;
    let text = this.partBytes === 0 ? `${JSON.stringify({ run: this.run })}\n` : '';
    for (const record of records) text += `${JSON.stringify(record)}\n`;
    this.folder.append(name, text);
    this.partBytes += text.length;
    this.trim();
  }

  private trim(): void {
    const parts = this.parts();
    const sizes = parts.map(({ name }) => this.folder.size(name));
    let total = sizes.reduce((sum, size) => sum + size, 0);
    for (let index = 0; index < parts.length - 1 && total > MAX_BYTES; index += 1) {
      this.folder.remove(parts[index]!.name);
      total -= sizes[index]!;
    }
  }

  /**
   * The oldest records `machineId` has not confirmed, up to about `maxBytes` of them: its own and the phone's, never
   * another computer's.
   */
  next(machineId: string, maxBytes = Infinity): Batch | null {
    for (const { name, run } of this.parts()) {
      const after = this.sent[machineId]?.[run] ?? 0;
      let context: NetRun | null = null;
      let upTo = 0;
      let bytes = 0;
      const records: SentRecord[] = [];
      for (const line of this.folder.read(name).split('\n')) {
        let value: { run?: NetRun } & Partial<NetRecord>;
        try {
          value = JSON.parse(line);
        } catch {
          // Cut short when the app was killed.
          continue;
        }
        if (value.run !== undefined) context = value.run;
        if (typeof value.seq !== 'number' || value.seq <= after) continue;
        if (records.length === MAX_BATCH || (records.length > 0 && bytes + line.length > maxBytes)) break;
        upTo = value.seq;
        const { machineId: of, ...record } = value as NetRecord;
        if (of !== null && of !== machineId) continue;
        records.push({ ...record, here: of === machineId });
        bytes += line.length;
      }
      if (upTo === 0) continue;
      // Only other computers' records were new here.
      if (records.length === 0) this.confirm(machineId, run, upTo);
      else if (context !== null) return { run: context, records, upTo };
    }
    return null;
  }

  /** `machineId` has everything of `run` up to `upTo`. */
  confirm(machineId: string, run: string, upTo: number): void {
    const runs = (this.sent[machineId] ??= {});
    if (upTo <= (runs[run] ?? 0)) return;
    runs[run] = upTo;
    const kept = new Set(this.parts().map((part) => part.run));
    for (const of of Object.values(this.sent)) for (const id of Object.keys(of)) if (!kept.has(id)) delete of[id];
    this.folder.replace(SENT, JSON.stringify(this.sent));
  }
}
