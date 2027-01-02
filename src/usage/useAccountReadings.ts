import { useEffect, useRef, useState } from 'react';
import { machineDisplayLabel, useMachinesStore } from '../machines/store';
import { machineTargetFor } from '../screens/terminal-screen/session-lookups';
import { BORROWED_PROVIDERS, readAccountMeters, readPeerAccounts } from './client';
import { onMeterChange } from './meterChanges';
import type { LastReset, LimitsAccount } from './usageMeters';

type Snapshot = { rows: LimitsAccount[]; offline: boolean };

// CDXC:AgentProviders 2026-12-23 DECISION: Q2054, show the latest Claude Swap reading
// across computers, and since the calmer accounts list (Q2389 A) the latest Codex Swap
// one too, as the desktop does (account_readings.rs). Supersedes the Claude-only rule of 2026-12-20.
//
// CDXC:AgentProviders 2027-01-02 DECISION: User, of Usage opening on "the computer picked in your chat list": "my chat
// list only shows everything unified. I don't have multiple computers in my chat list split, so there is a bug here".
// The Limits are one list of every computer's accounts: `selected` only gives the cards their order, an account it
// lacks or is signed out of comes from a computer that has it, and that computer does what its buttons ask.
export function useAccountReadings(
  selected: string,
  enabled: boolean,
  local: readonly LimitsAccount[] | null,
  interval: number,
) {
  const machines = useMachinesStore((state) => state.machines);
  const demo = machines.find((machine) => machine.id === selected)?.transport === 'demo';
  const peers = enabled && !demo
    ? machines.filter((machine) => machine.id !== selected && !machine.disabled && machine.transport !== 'demo')
    : [];
  const ids = JSON.stringify(peers.map((machine) => machine.id));
  const [snapshots, setSnapshots] = useState<Record<string, Snapshot>>({});
  const [peerCards, setPeerCards] = useState<Record<string, readonly LimitsAccount[]>>({});

  const refreshPeers = useRef<() => void>(() => {});

  useEffect(() => {
    const targets: string[] = JSON.parse(ids);
    if (targets.length === 0) return;
    const pending = new Map<string, symbol>();
    function poll(id: string) {
      if (pending.has(id)) return;
      const machine = machineTargetFor(id);
      if (!machine) return;
      const ticket = Symbol();
      pending.set(id, ticket);
      void readAccountMeters(machine).catch(() => null).then((rows) => {
        if (pending.get(id) !== ticket) return;
        pending.delete(id);
        setSnapshots((previous) => ({
          ...previous,
          [id]: { rows: rows ?? previous[id]?.rows ?? [], offline: rows === null },
        }));
      });
    }
    let live = true;
    // The whole cards are asked for when the view opens, on Refresh and after a change, not with every poll.
    const askCards = (id: string) => {
      const machine = machineTargetFor(id);
      const record = useMachinesStore.getState().machines.find((entry) => entry.id === id);
      if (!machine || !record) return;
      void readPeerAccounts(machine, machineDisplayLabel(record)).then(
        (found) => {
          if (live) setPeerCards((previous) => ({ ...previous, [id]: found }));
        },
        () => undefined,
      );
    };
    refreshPeers.current = () => {
      targets.forEach(poll);
      targets.forEach(askCards);
    };
    refreshPeers.current();
    const timer = setInterval(() => targets.forEach(poll), interval);
    const unsubscribe = onMeterChange((id) => {
      if (!targets.includes(id)) return;
      // A pause invalidates the previous result, even if the next read fails.
      pending.delete(id);
      setSnapshots((previous) => ({ ...previous, [id]: { rows: [], offline: false } }));
      poll(id);
    });
    return () => {
      live = false;
      refreshPeers.current = () => {};
      pending.clear();
      clearInterval(timer);
      unsubscribe();
    };
  }, [ids, interval]);

  const best = new Map<string, LimitsAccount>();
  for (const peer of peers) {
    const snapshot = snapshots[peer.id];
    if (!snapshot) continue;
    for (const row of snapshot.rows) {
      const previous = best.get(row.id);
      if (previous && (previous.readAt ?? 0) >= (row.readAt ?? 0)) continue;
      best.set(row.id, {
        ...row,
        readingFrom: machineDisplayLabel(peer),
        readingOffline: snapshot.offline,
      });
    }
  }
  const cardsOf = (id: string) =>
    peers.flatMap((peer) =>
      (peerCards[peer.id] ?? []).filter((row) => cardId(row) === id).map((row) => ({ peer, row })),
    );
  const newestReset = (account: LimitsAccount): LastReset | null =>
    account.hub
      ? account.lastReset
      : cardsOf(cardId(account)).reduce<LastReset | null>(
          (newest, { row: { lastReset: last } }) =>
            last !== null && (newest === null || Date.parse(last.at) > Date.parse(newest.at)) ? last : newest,
          account.lastReset,
        );
  const withReading = (account: LimitsAccount): LimitsAccount => {
    if (!BORROWED_PROVIDERS.includes(account.provider) || account.hub) return account;
    const source = best.get(account.id);
    if (!source || (account.limits.length && (account.readAt ?? 0) >= (source.readAt ?? 0))) return account;
    return {
      ...account,
      limits: source.limits,
      line: source.line,
      readAt: source.readAt,
      stale: source.stale,
      readingFrom: source.readingFrom,
      readingOffline: source.readingOffline,
      usageError: '',
    };
  };
  // The copy of an account on the computer that can use it: one signed in before one that is not.
  const elsewhere = (id: string): LimitsAccount | null => {
    const copies = cardsOf(id);
    const copy = copies.find(({ row }) => !row.signedOut && !row.signInIgnored) ?? copies[0];
    if (copy === undefined) return null;
    const { peer, row } = copy;
    return {
      ...withReading({
        ...row,
        readingFrom: machineDisplayLabel(peer),
        readingOffline: snapshots[peer.id]?.offline ?? false,
      }),
      lastReset: newestReset(row),
      machineId: peer.id,
      // Its place belongs to that computer's order, so it is not dragged here.
      limitsKey: '',
    };
  };
  const shown = new Set<string>();
  const accounts =
    local?.map((own) => {
      const id = cardId(own);
      shown.add(id);
      if (own.signedOut || own.signInIgnored) {
        const copy = elsewhere(id);
        if (copy !== null && !copy.signedOut && !copy.signInIgnored) return copy;
      }
      return { ...withReading(own), lastReset: newestReset(own) };
    }) ?? null;
  const others: LimitsAccount[] = [];
  for (const id of [...peers.flatMap((peer) => (peerCards[peer.id] ?? []).map(cardId)), ...best.keys()]) {
    if (shown.has(id)) continue;
    shown.add(id);
    const copy = elsewhere(id);
    if (copy !== null) others.push(copy);
    else {
      // Only its quick reading is here so far: shown, without resets to use.
      const row = best.get(id);
      if (row !== undefined) others.push({ ...row, resets: null, limitResets: [], limitsKey: '' });
    }
  }
  return { accounts, others, refreshPeers };
}

/** One name for an account on every computer: its id, and for a usage-only login or a hub's what it is called. */
function cardId(account: LimitsAccount): string {
  if (BORROWED_PROVIDERS.includes(account.provider) && !account.hub && !account.usageOnly) return account.id;
  return [account.provider, account.hub, account.email || account.name || account.id].join('\n');
}
