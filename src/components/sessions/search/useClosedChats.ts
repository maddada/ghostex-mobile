/**
 * The chats by day: every computer's open and closed ones while nothing is typed, or one project's closed ones (its
 * History), which are also searched here. The matching rules are in src/sessions/sessionSearch.ts.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { isLeftOutOfSearch, visibleSessions } from '../../../contract/mobileSummary';
import { useInventoryStore } from '../../../inventory/store';
import { machineDisplayLabel, type MachineRecord } from '../../../machines/store';
import { chatId, historyNames, type ComputerNames } from '../../../search/names';
import { useSettingsStore } from '../../../settings/store';
import { searchClosedSessions } from '../../../sessions/closedSessions';
import { sessionIdWord } from '../../../sessions/shortSessionId';
import {
  searchSessions,
  type ChatMatch,
  type ClosedSession,
  type SessionSearchGroup,
  type SessionSearchSource,
} from '../../../sessions/sessionSearch';

/** Each keystroke would be an SSH round trip per computer; wait for a pause in typing. */
const CLOSED_QUERY_DEBOUNCE_MS = 300;

export function useClosedChats({
  visible,
  machines,
  query,
  projectId,
}: {
  visible: boolean;
  /** The computers that answered; none while the search is closed. */
  machines: readonly MachineRecord[];
  query: string;
  /** Lists only this project's closed chats. */
  projectId: string | null;
}): { groups: SessionSearchGroup[]; loading: boolean; failures: readonly string[]; retry: () => void } {
  const inventoriesByMachineId = useInventoryStore((state) => state.inventoriesByMachineId);
  const showShortIds = useSettingsStore((state) => state.settings.sessionsShowShortIds);
  const lookup = projectId && showShortIds && query.trim().split(/\s+/).some(sessionIdWord) ? visible : null;
  const [closedByMachine, setClosedByMachine] = useState<Record<string, ClosedSession[]>>({});
  const [idChats, setIdChats] = useState<Record<string, ComputerNames>>({});
  const [chatMatchesByMachine, setChatMatchesByMachine] = useState<Record<string, ChatMatch[]>>({});
  const [loading, setLoading] = useState(true);
  const [failures, setFailures] = useState<string[]>([]);
  /** Bumped by the failed card's Try again, to read the closed sessions again. */
  const [attempt, setAttempt] = useState(0);
  const generation = useRef(0);
  const ids = machines.map((machine) => machine.id).join('\n');

  const [shown, setShown] = useState(visible);
  if (shown !== visible) setShown(visible);
  if (visible && !shown) setIdChats({});

  useEffect(() => {
    if (lookup === false) return;
    const asked = ++generation.current;
    setLoading(true);
    const timer = setTimeout(
      () => {
        const nowMs = Date.now();
        void Promise.all(
          machines.map(async (machine) => {
            try {
              const ordinary = searchClosedSessions(machine, query, nowMs, projectId ?? undefined);
              if (!lookup) return { machine, found: await ordinary };
              const names = historyNames(machine, idChats[machine.id]);
              const [main, read] = await Promise.allSettled([ordinary, names]);
              const found = main.status === 'fulfilled' ? main.value : null;
              return { machine, found, names: read.status === 'fulfilled' ? read.value : undefined };
            } catch {
              return { machine, found: null };
            }
          }),
        ).then((answers) => {
          if (asked !== generation.current) return;
          const next: Record<string, ClosedSession[]> = {};
          const chats: Record<string, ChatMatch[]> = {};
          const failed: string[] = [];
          const byId: Record<string, ComputerNames> = {};
          for (const { machine, found, names } of answers) {
            if (names) byId[machine.id] = names;
            if (lookup && !names && found !== null) failed.push(machineDisplayLabel(machine));
            if (found === null) {
              failed.push(machineDisplayLabel(machine));
            } else {
              next[machine.id] = found.sessions;
              chats[machine.id] = found.chatMatches;
            }
          }
          setClosedByMachine(next);
          if (lookup) setIdChats((held) => ({ ...held, ...byId }));
          setChatMatchesByMachine(chats);
          setFailures(failed);
          setLoading(false);
        });
      },
      query.trim().length > 0 ? CLOSED_QUERY_DEBOUNCE_MS : 0,
    );
    return () => {
      generation.current += 1;
      clearTimeout(timer);
    };
    // `machines` changes on every poll, `idChats` on every answer; refetch only when computers, scope or query change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, ids, projectId, attempt, lookup]);

  const sources = useMemo((): SessionSearchSource[] => {
    // The phone lists one computer at a time, so a result names its computer once there are several.
    const nameMachines = machines.length > 1;
    return machines.flatMap((machine) => {
      const summary = inventoriesByMachineId[machine.id]?.summary;
      if (summary == null) return [];
      return [
        {
          machineId: machine.id,
          machineLabel: nameMachines ? machineDisplayLabel(machine) : '',
          customSessionTags: summary.customSessionTags,
          // Workers are never searched (`isLeftOutOfSearch`).
          open: visibleSessions(summary.sessions)
            .filter((session) => !isLeftOutOfSearch(session))
            .map((session) => ({ session, projectLabel: session.projectName.trim() })),
          closed: closedByMachine[machine.id] ?? [],
          byId: (project: string, id: string) => idChats[machine.id]?.byId.get(chatId(project, id))?.closed,
          active: summary.sessions,
          chatMatches: chatMatchesByMachine[machine.id] ?? [],
        },
      ];
    });
  }, [machines, inventoriesByMachineId, closedByMachine, idChats, chatMatchesByMachine]);

  const groups = useMemo(
    () =>
      searchSessions(
        sources,
        query,
        Date.now(),
        projectId !== null ? { closedOnly: true, projectId, showShortIds } : undefined,
      ),
    [sources, query, projectId, showShortIds],
  );
  return { groups, loading, failures, retry: useCallback(() => setAttempt((count) => count + 1), []) };
}
