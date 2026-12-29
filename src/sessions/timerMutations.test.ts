/** Run with `bun test src/sessions/timerMutations.test.ts`. */

import { applyOptimisticMutations, type PendingInventoryMutation } from '../inventory/optimistic';
import type { GhostexMobileSummary } from '../contract/mobileSummary';
import { cancelDelayedSendMutation, closeAfterDoneMutation } from './sessionCommands';

declare const test: (name: string, body: () => void) => void;
declare const expect: (value: unknown) => { toBe(value: unknown): void; toEqual(value: unknown): void };

const list = (row: object): GhostexMobileSummary =>
  ({ sessions: [{ sessionId: 'G1', projectId: 'P1', ...row }], projects: [] }) as unknown as GhostexMobileSummary;
const shown = (row: object, change: PendingInventoryMutation['change']) =>
  applyOptimisticMutations(list(row), [
    { id: 'm1', change, phase: 'inFlight', confirmAfterRevision: null, confirmationMisses: 0 },
  ]).sessions[0];

test('Close After Done turns on the press, and off with its countdown', () => {
  expect(shown({ closeAfterDone: false }, closeAfterDoneMutation('G1', false)).closeAfterDone).toBe(true);
  const off = shown(
    { closeAfterDone: true, closeAfterDoneDeadlineAt: '2026-12-28T20:00:00Z' },
    closeAfterDoneMutation('G1', true),
  );
  expect([off.closeAfterDone, off.closeAfterDoneDeadlineAt]).toEqual([false, '']);
});

test('a cancelled Delayed Send leaves its row on the press', () => {
  const row = shown(
    { delayedSendRemainingLabel: '4m', sendWhenAgentStopsActive: true },
    cancelDelayedSendMutation('G1'),
  );
  expect([row.delayedSendRemainingLabel, row.sendWhenAgentStopsActive]).toEqual(['', false]);
});
