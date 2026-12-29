/**
 * The Live pages of the search: each computer looks through its own, by their words, the user's answers and their
 * videos (livePages/search.ts).
 */

import { askLivePages, type LivePagesAnswer, type NoPageSearch } from '../livePages/search';
import type { MachineRecord } from '../machines/store';

/** Asked of each computer: what the Pages kind lists before anything is typed. */
const PAGES = 100;

/** `answer` is null from a computer that cannot be asked, and `why` says why. */
export type ComputerPages = { answer: LivePagesAnswer | null; why: NoPageSearch | null };

/** Throws when the computer does not answer. */
export async function searchPages(machine: MachineRecord, query: string): Promise<ComputerPages> {
  const answer = await askLivePages(machine, { query, limit: PAGES });
  return typeof answer === 'string' ? { answer: null, why: answer } : { answer, why: null };
}
