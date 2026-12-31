/** The native side's own timings of one connect (`dialReport`), as steps of the dial they belong to. */
import { netStep, type NetOutcome, type NetSpan } from './netlog';

type Step = { name: string; startMs: number; ms: number | null; outcome: NetOutcome | null };
type Native = { dialReport?(id: string): Promise<{ steps: Step[] } | null> };

/**
 * Adds the steps of `id`'s last connect, which began at `startedMono` (`netNow`, taken right before the call). `native`
 * is handed in, because src/remote/earlyConnect.ts runs before its package is loaded. Not waited for by a connect.
 */
export async function addDialSteps(native: unknown, id: string, startedMono: number, dial?: NetSpan): Promise<void> {
  try {
    const report = await (native as Native).dialReport?.(id);
    for (const { name, startMs, ms, outcome } of report?.steps ?? []) {
      if (ms !== null && outcome !== null) netStep(id, name, startedMono + startMs, ms, outcome, undefined, dial);
    }
  } catch {
    // The dial's own time is there without them.
  }
}
