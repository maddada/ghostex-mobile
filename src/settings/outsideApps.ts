/**
 * The apps outside Ghostex (Claude, ChatGPT, Grok Bot and others) that may use a computer, seen and changed from the
 * phone: `/api/outsideApps` on that computer. Every change is asked of the computer, and its answer is what shows.
 *
 * CDXC:OutsideApps 2026-12-30 DECISION: the user wants apps connected with a code, approved "on computer and phone"
 * (the page "Ghostex in other apps"). The phone has the desktop's steps: the user types the code the app's sign-in
 * page shows, and nothing here ever shows a code to compare, because a stranger can start a sign-in too. No push for
 * one that waits, for the same reason.
 * CDXC:OutsideApps 2026-12-30 WHY: a computer older than the feature has no such endpoint and stays off the page
 * quietly. `notFound` means that only for `read`: for a change it is an app that is gone.
 * SEE-ALSO: server/src/outside_apps/http.rs in the Ghostex repo (what every call does and who may make it).
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { create } from 'zustand';

import { chatMachineLink } from '../chat/rust/machine-link';
import { isDemoMachine } from '../demo/identity';
import type { MachineConnectionTarget } from '../machines/credentials';
import { isMachineEnabled, useMachinesStore, type MachineRecord } from '../machines/store';
import { checkOwner } from '../security/ownerCheck';
import { parseOtherComputers, parseOutsideApps, type OtherComputer, type OutsideAppsState } from './outsideAppsState';
import { settingsComputerAmong, useSettingsComputerPick } from './settingsComputer';

/** Opening the tunnel takes a while. */
const TIMEOUT_MS = 60_000;
const READ_TIMEOUT_MS = 15_000;
/** How long a computer's answer to the probe is trusted before Settings asks again. */
const PROBE_FRESH_MS = 2 * 60_000;

type Params = Record<string, unknown> & { op: string };

export type Refusal = { code: string; message: string };
export type Answered<T> = { ok: true; value: T } | { ok: false; refusal: Refusal };

/** The computer's switch "Require Face ID to approve" is on, and this yes came without it. */
const PRESENCE_REQUIRED = 'presenceRequired';

/**
 * A call to a computer. When it gives an app more there and that computer asks for a check before a yes, this phone's
 * Face ID, fingerprint or screen lock comes first: `reason` is what its prompt says. Cancelled: nothing was given.
 */
export async function callOutsideApps(
  machine: MachineConnectionTarget,
  params: Params,
  reason = '',
): Promise<Answered<unknown>> {
  const answer = await call(machine, params);
  if (answer.ok || answer.refusal.code !== PRESENCE_REQUIRED || reason.length === 0) return answer;
  // A phone that can't check says no too: the switch asks for a check, and the computer can do it.
  if ((await checkOwner(reason)) !== 'passed') return answer;
  return call(machine, { ...params, confirmed: true });
}

async function call(machine: MachineConnectionTarget, params: Params): Promise<Answered<unknown>> {
  try {
    const timeout = params.op === 'read' ? READ_TIMEOUT_MS : TIMEOUT_MS;
    const answer = await chatMachineLink(machine).rpc('outsideApps', params, timeout);
    if (answer.error !== null) {
      return { ok: false, refusal: { code: answer.error.code ?? '', message: answer.error.message } };
    }
    return { ok: true, value: answer.result };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, refusal: { code: 'unreachable', message } };
  }
}

/** A call whose answer is the whole state again. */
export async function changeOutsideApps(
  machine: MachineConnectionTarget,
  params: Params,
  reason = '',
): Promise<Answered<OutsideAppsState>> {
  const answer = await callOutsideApps(machine, params, reason);
  if (!answer.ok) return answer;
  const state = parseOutsideApps(answer.value);
  if (state !== null) return { ok: true, value: state };
  return { ok: false, refusal: { code: 'unread', message: 'Something went wrong. Try again.' } };
}

export type OutsideAppsReading =
  | { kind: 'values'; state: OutsideAppsState }
  /** Its Ghostex is older than the feature: the phone shows nothing for it. */
  | { kind: 'hidden' }
  | { kind: 'failed'; message: string };

export async function readOutsideApps(machine: MachineConnectionTarget): Promise<OutsideAppsReading> {
  const answer = await changeOutsideApps(machine, { op: 'read' });
  if (answer.ok) return { kind: 'values', state: answer.value };
  const { code, message } = answer.refusal;
  return code === 'notFound' || code === 'forbidden' ? { kind: 'hidden' } : { kind: 'failed', message };
}

/**
 * The user's other computers with their projects, asked once: every one of them has to answer first. None while they
 * are asked, and on a computer whose Ghostex doesn't know the question.
 */
export function useOtherComputers(machine: MachineRecord): readonly OtherComputer[] {
  const [computers, setComputers] = useState<readonly OtherComputer[]>([]);
  // Its record is a new one each time it answers.
  const asked = useRef(machine);
  asked.current = machine;
  useEffect(() => {
    let gone = false;
    void callOutsideApps(asked.current, { op: 'computers' }).then((answer) => {
      if (answer.ok && !gone) setComputers(parseOtherComputers(answer.value));
    });
    return () => {
      gone = true;
    };
  }, [machine.id]);
  return computers;
}

type ProbeState = {
  /** Per computer: whether it knows outside apps, and when it was asked. */
  probes: Record<string, { knows: boolean; at: number }>;
};

const useProbe = create<ProbeState>(() => ({ probes: {} }));
const probing = new Set<string>();

function usableMachines(all: MachineRecord[]): MachineRecord[] {
  return all.filter((entry) => isMachineEnabled(entry) && !isDemoMachine(entry));
}

/** Records what a read of `machineId` said, so Settings lists the page by it. */
export function noteOutsideAppsReading(machineId: string, reading: OutsideAppsReading): void {
  if (reading.kind === 'failed') return;
  useProbe.setState((state) => ({
    probes: { ...state.probes, [machineId]: { knows: reading.kind === 'values', at: Date.now() } },
  }));
}

/** Asks each computer not asked lately. One that can't be reached keeps its last answer. */
function probe(machines: MachineRecord[]): void {
  const now = Date.now();
  for (const machine of usableMachines(machines)) {
    const known = useProbe.getState().probes[machine.id];
    if (probing.has(machine.id) || (known !== undefined && now - known.at < PROBE_FRESH_MS)) continue;
    probing.add(machine.id);
    void readOutsideApps(machine)
      .then((reading) => noteOutsideAppsReading(machine.id, reading))
      .finally(() => probing.delete(machine.id));
  }
}

/** Whether Settings lists Apps: some computer knows them. Asks the computers as Settings shows. */
export function useOutsideAppsListed(): boolean {
  const all = useMachinesStore((state) => state.machines);
  const probes = useProbe((state) => state.probes);
  useEffect(() => {
    probe(all);
  }, [all]);
  return usableMachines(all).some((machine) => probes[machine.id]?.knows === true);
}

/**
 * The computers Settings › Apps offers, and the one it shows: the computer Settings changes, while it is one of them.
 * `ask` off reads what is already known, without asking the computers.
 */
export function useOutsideAppsComputer(ask = true): { machine: MachineRecord | null; machines: MachineRecord[] } {
  const all = useMachinesStore((state) => state.machines);
  const selectedId = useMachinesStore((state) => state.selectedMachineId);
  const probes = useProbe((state) => state.probes);
  const pickedId = useSettingsComputerPick();
  useEffect(() => {
    if (ask) probe(all);
  }, [all, ask]);
  return useMemo(() => {
    const machines = usableMachines(all).filter((entry) => probes[entry.id]?.knows === true);
    return { machine: settingsComputerAmong(machines, pickedId, selectedId), machines };
  }, [all, probes, pickedId, selectedId]);
}
