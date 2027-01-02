import type { DraftVersion, UserAction } from './actions';
import { randomUuid } from './host-records';
import { dropKeptPictures, keepPictures, readKeptPicture, sweepKeptPictures } from './keptPictures';
import { pictureEntries, removePictureEntry, savePictureEntry, type PictureEntry } from './pictureJournal';
import { findUploadTokens, landedReferences, replaceUploadToken } from './uploadTokens';

type Local = { uri: string; name?: string };
type Upload = { id: number; file: Local; movedTo?: string };
type Row = { id?: string; text?: string; boxed?: boolean; unsent?: unknown; goes?: unknown };
type Target = { key: string; pairing?: string; offline?: boolean; keepsSends?: boolean };
const here = (key: string) => pictureEntries().filter((entry) => entry.key === key);
const pictures = (entry: PictureEntry) => entry.files.map((file) => file.picture);

function forget(entry: PictureEntry): void {
  removePictureEntry(entry.action.sendRequestId);
  dropKeptPictures(pictures(entry));
}

export function sweepPictures(): void {
  void sweepKeptPictures(async () => pictureEntries().flatMap(pictures));
}

/** Include a tap interrupted between the phone's save and the chat's first durable write. */
export function withPendingPictures(prefix: string, records: [string, string][]): [string, string][] {
  const combined = new Map(records);
  for (const { key, action, phase } of pictureEntries()) {
    if (phase !== 'pending' || !key.startsWith(prefix)) continue;
    const rows = JSON.parse(combined.get(key) ?? '[]') as Row[];
    if (!rows.some((row) => row.id === action.sendRequestId)) {
      rows.push({ id: action.sendRequestId, unsent: { picturesAtMs: action.sentAtMs } });
      combined.set(key, JSON.stringify(rows));
    }
  }
  return [...combined];
}

export class PictureQueue {
  readonly uploads = new Map<number, Upload>();
  // Coalesce a late completion and an immediate retry. A later request from the
  // core means it never saw this answer, so reissue it using the stored paths.
  private readonly resolved = new Map<string, number>();
  private readonly afterUpload = new Map<string, () => void>();
  private readonly activeKeys = new Set<string>();
  private readonly draftKeys = new Set<string>();
  private readonly busy = new Set<string>();
  private readonly warned = new Set<string>();

  constructor(
    private readonly target: () => Target,
    private readonly explain: (message: string) => void,
  ) {}

  /** Return the original action for other kinds of sends. Never send just the words. */
  prepare(action: UserAction, detach: (id: number) => void): UserAction | null {
    if (action.type !== 'send' && action.type !== 'queue') return action;
    const tokens = [...new Set(findUploadTokens(action.text).map((token) => token.token))];
    if (!tokens.length && !/\[Image #\d+\]\(/u.test(action.text)) return action;
    const { key, pairing, offline, keepsSends } = this.target();
    if (!tokens.length && !offline) return action;
    if (!pairing || !keepsSends) {
      if (offline) {
        this.explain(
          "This computer can't receive pictures automatically. Your draft is still here. Press Send when it reconnects.",
        );
        return null;
      }
      if (tokens.every((token) => this.uploads.has(token) && !this.uploads.get(token)?.movedTo)) return action;
      this.explain('A picture is missing. Attach it again to send this message.');
      return null;
    }
    const id = randomUuid();
    let copies: ReturnType<typeof keepPictures> = [];
    let kept: PictureEntry['action'];
    try {
      const drafts = here(key).filter((entry) => entry.phase === 'draft' && entry.action.pairing === pairing);
      const local = tokens.map((token) => {
        const live = this.uploads.get(token);
        if (live && !live.movedTo) return live.file;
        const file = drafts.flatMap((entry) => entry.files).find((file) => file.token === token);
        if (!file) throw new Error('Missing picture');
        return readKeptPicture(file.picture);
      });
      copies = keepPictures(local);
      kept = {
        type: 'keepPictures',
        text: action.text,
        pairing,
        sendRequestId: id,
        draftVersion: action.draftVersion,
        sentAtMs: Date.now(),
        paused: action.paused === true,
        queue: action.type === 'queue',
        interrupt: action.interrupt === true,
        sendNow: action.sendNow === true,
        unsendMs: Number(action.unsendMs ?? 0),
      };
      savePictureEntry({
        key,
        action: kept,
        phase: 'pending',
        files: copies.map((picture, i) => ({ token: tokens[i]!, picture })),
      });
    } catch {
      dropKeptPictures(copies);
      this.explain(
        "Couldn't save the pictures on this phone. Check the pictures and free space, then press Send again.",
      );
      return null;
    }
    this.activeKeys.add(key);
    // The original network calls may still land. Their answers now belong to this message alone.
    for (const [token, upload] of this.uploads) {
      if (upload.movedTo) continue;
      upload.movedTo = tokens.includes(token) ? id : 'discarded';
      detach(upload.id);
    }
    return kept;
  }

  /** A previous run may have left this same draft on disk after the tap. */
  boot(text: unknown, version: Partial<DraftVersion>, reserve: (token: number) => void): boolean {
    const { key } = this.target();
    let submitted = false;
    for (const { action, files, phase } of here(key)) {
      this.activeKeys.add(key);
      if (phase === 'draft') this.draftKeys.add(key);
      for (const file of files) reserve(file.token);
      if (
        phase !== 'draft' &&
        action.text === text &&
        version.draftId === action.draftVersion.draftId &&
        version.revision === action.draftVersion.revision
      )
        submitted = true;
    }
    return submitted;
  }

  recover(ids: readonly unknown[] = []): UserAction[] {
    const { key } = this.target();
    this.resolved.clear();
    const pending: UserAction[] = [];
    for (const entry of here(key)) {
      this.activeKeys.add(key);
      // Recover the original pairing even if this entry was paired again. The core
      // shows “Not sent” in that case. Upload still requires the original pairing.
      if (entry.phase !== 'pending') continue;
      if (ids.includes(entry.action.sendRequestId)) savePictureEntry({ ...entry, phase: 'queued' });
      else pending.push(entry.action);
    }
    return pending;
  }

  refused(id: unknown): void {
    const { key } = this.target();
    const entry = here(key).find((entry) => entry.action.sendRequestId === id);
    if (!entry) return;
    this.draftKeys.add(key);
    savePictureEntry({ ...entry, phase: 'draft' });
  }

  tracks(key: string): boolean {
    return this.activeKeys.has(key);
  }

  /** Called only after the chat record is durable. From now on only the core may retry or cancel it. */
  written(key: string, value: string | null): void {
    const entries = here(key);
    if (!entries.length) {
      this.activeKeys.delete(key);
      return;
    }
    const rows = JSON.parse(value ?? '[]') as Row[];
    for (const entry of entries) {
      const row = rows.find((row) => row.id === entry.action.sendRequestId);
      if (row?.boxed && row.text && findUploadTokens(row.text).length) {
        this.resolved.delete(entry.action.sendRequestId);
        this.afterUpload.delete(entry.action.sendRequestId);
        this.draftKeys.add(key);
        if (entry.phase !== 'draft') savePictureEntry({ ...entry, phase: 'draft' });
      } else if (row && (row.unsent || row.goes)) {
        if (entry.phase === 'pending') savePictureEntry({ ...entry, phase: 'queued' });
      } else if (entry.phase === 'queued') {
        this.resolved.delete(entry.action.sendRequestId);
        this.afterUpload.delete(entry.action.sendRequestId);
        forget(entry);
      }
    }
  }

  // A write that started before Cancel cannot discard a picture just handed back to the field.
  draftIds(key: string): Set<string> | undefined {
    if (!this.draftKeys.has(key)) return;
    return new Set(
      here(key)
        .filter((entry) => entry.phase === 'draft')
        .map((entry) => entry.action.sendRequestId),
    );
  }

  draftWritten(key: string, text: string, ids = this.draftIds(key)): void {
    if (!ids?.size) return;
    const present = new Set(findUploadTokens(text).map((t) => t.token));
    for (const entry of here(key)) {
      if (
        ids.has(entry.action.sendRequestId) &&
        entry.phase === 'draft' &&
        !entry.files.some((file) => present.has(file.token))
      )
        forget(entry);
    }
  }

  private current(id: string, text?: string): PictureEntry | undefined {
    const { key, pairing } = this.target();
    return here(key).find(
      (entry) =>
        entry.action.sendRequestId === id &&
        entry.phase !== 'draft' &&
        entry.action.pairing === pairing &&
        (text === undefined || text === entry.action.text),
    );
  }

  private landed(id: string, token: number, path: string): void {
    const entry = this.current(id);
    const file = entry?.files.find((file) => file.token === token);
    if (!entry || !file || file.path || !path) return;
    file.path = path;
    savePictureEntry(entry);
  }

  /** True when a queue entry already took this upload. A late failure must not alter the next draft. */
  finished(token: number | undefined, path?: string): boolean {
    if (token === undefined) return false;
    const upload = this.uploads.get(token);
    this.uploads.delete(token);
    if (!upload?.movedTo) return false;
    if (path && upload.movedTo !== 'discarded') {
      try {
        this.landed(upload.movedTo, token, path);
      } catch {
        /* The private copy still exists. */
      }
    }
    const resume = this.afterUpload.get(upload.movedTo);
    this.afterUpload.delete(upload.movedTo);
    resume?.();
    return true;
  }

  async upload(
    fields: Record<string, unknown>,
    send: (file: Local) => Promise<string>,
    dispatch: (action: UserAction) => void,
  ): Promise<void> {
    const { sendRequestId: id, text, pairing } = fields;
    if (
      typeof id !== 'string' ||
      typeof text !== 'string' ||
      typeof pairing !== 'string' ||
      this.busy.has(id) ||
      (this.resolved.get(id) ?? 0) > Date.now() ||
      this.target().pairing !== pairing
    )
      return;
    this.busy.add(id);
    try {
      const entry = this.current(id, text);
      if (!entry || entry.phase !== 'queued') return;
      for (const file of entry.files) {
        const latest = this.current(id, text);
        if (!latest) return;
        if (latest.files.some((item) => item.token === file.token && item.path)) continue;
        if (this.uploads.get(file.token)?.movedTo === id) {
          this.afterUpload.set(id, () => {
            void this.upload(fields, send, dispatch);
          });
          return;
        }
        const path = await send(readKeptPicture(file.picture));
        if (!path || !this.current(id, text)) return;
        this.landed(id, file.token, path);
      }
      const complete = this.current(id, text);
      if (!complete) return;
      let resolved = text;
      for (const token of findUploadTokens(text)) {
        const path = complete.files.find((file) => file.token === token.token)?.path;
        if (!path) throw new Error('Missing picture');
        const currentToken = findUploadTokens(resolved)[0];
        if (!currentToken || currentToken.token !== token.token) return;
        const replacement = landedReferences(resolved, currentToken, [path]);
        const edit = replaceUploadToken(resolved, token.token, replacement);
        if (!edit) throw new Error('Picture moved');
        resolved = edit.text;
      }
      if (findUploadTokens(resolved).length !== 0) return;
      dispatch({ type: 'picturesUploaded', sendRequestId: id, text: resolved, pairing });
      this.resolved.set(id, Date.now() + 1000);
    } catch {
      if (!this.warned.has(id)) {
        this.warned.add(id);
        this.explain("Couldn't upload a picture. The message is still on this phone and will try again.");
      }
    } finally {
      this.busy.delete(id);
    }
  }
}
