/**
 * The sheets a `LastingSheets` draws for the cards, rows and headers inside it, so a sheet stays until it has closed also
 * when what opened it goes first.
 */

/** How long a sheet stays after its owner went: its slide out, and the longest wait of `AppModal.tsx`, with room. */
export const OUTLIVES_MS = 5000;

type Sheet = { visible: boolean };
type Kept<Props extends Sheet> = { key: string; props: Props; expires: ReturnType<typeof setTimeout> | null };

export class SheetKeeper<Props extends Sheet> {
  private sheets: readonly Kept<Props>[] = [];
  private readonly listeners = new Set<() => void>();

  read = (): readonly Kept<Props>[] => this.sheets;
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  /** What the owner gives its sheet now. One that was never open is not drawn. */
  give(key: string, props: Props): void {
    const kept = this.sheets.find((sheet) => sheet.key === key);
    if (kept === undefined && !props.visible) return;
    if (kept?.expires != null) clearTimeout(kept.expires);
    const next = { key, props, expires: null };
    this.change(kept === undefined ? [...this.sheets, next] : this.sheets.map((sheet) => (sheet === kept ? next : sheet)));
  }

  /** The owner left the tree: its sheet closes as if the owner had closed it, and goes after that. */
  ownerLeft(key: string): void {
    const kept = this.sheets.find((sheet) => sheet.key === key);
    if (kept === undefined) return;
    if (kept.expires !== null) clearTimeout(kept.expires);
    const expires = setTimeout(() => this.change(this.sheets.filter((sheet) => sheet.key !== key)), OUTLIVES_MS);
    const next = { key, props: { ...kept.props, visible: false }, expires };
    this.change(this.sheets.map((sheet) => (sheet === kept ? next : sheet)));
  }

  private change(sheets: readonly Kept<Props>[]): void {
    this.sheets = sheets;
    for (const listener of this.listeners) listener();
  }
}
