import { claudeCloudCloseSleeps } from '../contract/claudeCloud';
import { cloneCollectionsState } from '../contract/collectionsState';
import { parseProjectCollections, type GhostexMobileSummary, type GhostexSession } from '../contract/mobileSummary';

export type OptimisticSessionPatch = Partial<
  Pick<
    GhostexSession,
    | 'title'
    | 'displayTitle'
    | 'displayTitleTooltip'
    | 'isPinned'
    | 'sidebarOrder'
    | 'isParked'
    | 'sessionTag'
    | 'sessionNote'
    | 'isSleeping'
    | 'isLive'
    | 'status'
    | 'activity'
    | 'attentionAcknowledged'
    | 'nativePaneState'
    | 'snoozedUntil'
    | 'closeAfterDone'
    | 'closeAfterDoneDeadlineAt'
    | 'delayedSendDeadlineAt'
    | 'delayedSendRemainingLabel'
    | 'sendWhenAgentStopsActive'
    | 'sendWhenAllProjectSessionsStopActive'
  >
>;

export type OptimisticInventoryChange =
  | {
      kind: 'sessionPatch';
      sessionId: string;
      patch: OptimisticSessionPatch;
      confirmPatch: OptimisticSessionPatch;
    }
  | { kind: 'sessionClose'; sessionId: string; projectId?: string }
  /** A chat on its way to another project of its computer: listed there already, and still the chat it was. */
  | { kind: 'sessionMove'; sessionId: string; projectId: string; toProjectId: string }
  | { kind: 'projectRename'; projectId: string; name: string }
  /** A project that is being closed or removed; its chats leave the list with it. */
  | { kind: 'projectHide'; projectId: string }
  | { kind: 'projectCollections'; state: unknown }
  | { kind: 'projectOrder'; projectOrder: string[] };

export type PendingInventoryMutation = {
  id: string;
  change: OptimisticInventoryChange;
  phase: 'inFlight' | 'committed';
  confirmAfterRevision: number | null;
  confirmationMisses: number;
};

export type ReconciledInventory = {
  summary: GhostexMobileSummary;
  pending: PendingInventoryMutation[];
  divergentMutationIds: string[];
};

export const MAX_OPTIMISTIC_CONFIRMATION_MISSES = 3;

export function optimisticChangeResourceKey(change: OptimisticInventoryChange): string {
  switch (change.kind) {
    case 'sessionPatch':
    case 'sessionClose':
    case 'sessionMove':
      return `session:${change.sessionId}`;
    case 'projectRename':
    case 'projectHide':
      return `project:${change.projectId}`;
    case 'projectCollections':
      return 'project-collections';
    case 'projectOrder':
      return 'project-order';
  }
}

function arraysEqual(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function canonicalCollectionsState(raw: unknown): string {
  const state = cloneCollectionsState(raw);
  const collectionIds = [...state.order];
  for (const collectionId of Object.keys(state.collections).sort()) {
    if (!collectionIds.includes(collectionId)) collectionIds.push(collectionId);
  }
  return JSON.stringify({
    order: collectionIds,
    collections: collectionIds.map((collectionId) => {
      const collection = state.collections[collectionId];
      return collection === undefined
        ? null
        : {
            collectionId,
            title: collection.title,
            color: collection.color,
            projectIds: collection.projectIds,
          };
    }),
    nextCollectionNumber: state.nextCollectionNumber,
  });
}

function sessionKey(session: Pick<GhostexSession, 'projectId' | 'sessionId'>): string {
  return `${session.projectId}\u001f${session.sessionId}`;
}

function isRunningForCloudSleep(session: GhostexSession): boolean {
  return !session.isSleeping && session.status !== 'stopped';
}

/**
 * Whether `opener` opened this subworker. The parser gives one under a coordinator's worker its opener in the
 * coordinator fields and leaves the lead fields empty (`parseSession`); every other one has it in the lead fields.
 */
function isSubworkerOf(session: GhostexSession, opener: GhostexSession): boolean {
  if (session.isSubworker !== true) return false;
  return hasCoordinatorFields(session)
    ? session.coordinatorProjectId === opener.projectId && session.coordinatorSessionId === opener.sessionId
    : session.leadProjectId === opener.projectId && session.leadSessionId === opener.sessionId;
}

function hasCoordinatorFields(session: GhostexSession): boolean {
  return (session.coordinatorSessionId ?? '').length > 0;
}

/** gxserver closes a coordinator's own threads with it, and leaves the ones it only stands in for open. */
function isOwnThreadOf(session: GhostexSession, coordinator: GhostexSession): boolean {
  return (
    coordinator.isCoordinator &&
    session.coordinatorStandsIn !== true &&
    session.coordinatorProjectId === coordinator.projectId &&
    session.coordinatorSessionId === coordinator.sessionId
  );
}

/**
 * The workers the `closed` coordinators only stood in for stay open, and which coordinator takes them next is the
 * computer's to say. Until it does they would stand loose in the list, so the lists leave them out, with everything
 * under them; the sessions themselves stay, for their open tabs (gx-core presentation_store/waiting_rows.rs).
 */
function awaitNextPlace(sessions: GhostexSession[], closed: ReadonlySet<string>): GhostexSession[] {
  const isUnder = (session: GhostexSession, parents: ReadonlySet<string>): boolean => {
    const { coordinatorProjectId, coordinatorSessionId, leadProjectId, leadSessionId } = session;
    const [projectId, sessionId] = hasCoordinatorFields(session)
      ? [coordinatorProjectId, coordinatorSessionId]
      : [leadProjectId, leadSessionId];
    return parents.has(sessionKey({ projectId: projectId ?? '', sessionId: sessionId ?? '' }));
  };
  const waiting = new Set<string>();
  let found = sessions.filter((session) => session.coordinatorStandsIn === true && isUnder(session, closed));
  while (found.length > 0) {
    for (const session of found) waiting.add(sessionKey(session));
    found = sessions.filter((session) => !waiting.has(sessionKey(session)) && isUnder(session, waiting));
  }
  if (waiting.size === 0) return sessions;
  return sessions.map((session) =>
    waiting.has(sessionKey(session)) ? { ...session, waitsForPlace: true as const } : session,
  );
}

/**
 * Optimistically removes a closing session together with every descendant that closes atomically
 * with it on gxserver (coordinator threads transitively across sub-coordinators, subworkers inside
 * a closing coordinator tree, and quiet finished subworkers of a standalone worker), and reparents
 * any open subworker of a closing worker up to its surviving open coordinator so nested rows never
 * flash into the top-level list.
 */
function applySessionClose(summary: GhostexMobileSummary, sessionId: string, projectId?: string): GhostexMobileSummary {
  const target = summary.sessions.find(
    (session) => session.sessionId === sessionId && (projectId === undefined || session.projectId === projectId),
  );
  if (target === undefined) {
    return {
      ...summary,
      sessions: summary.sessions.filter(
        (session) => !(session.sessionId === sessionId && (projectId === undefined || session.projectId === projectId)),
      ),
    };
  }

  const targetKey = sessionKey(target);
  const removed = new Set<string>([targetKey]);
  const canCascadeHide = (session: GhostexSession): boolean =>
    session.status !== 'stopped' && !(claudeCloudCloseSleeps(session.claudeCloud) && isRunningForCloudSleep(session));

  if (target.isCoordinator) {
    const closingTree: GhostexSession[] = [target];
    for (let index = 0; index < closingTree.length; index++) {
      const parent = closingTree[index]!;
      for (const candidate of summary.sessions) {
        if (!isOwnThreadOf(candidate, parent) && !isSubworkerOf(candidate, parent)) continue;
        const key = sessionKey(candidate);
        if (removed.has(key) || !canCascadeHide(candidate)) continue;
        removed.add(key);
        closingTree.push(candidate);
      }
    }
    return {
      ...summary,
      sessions: awaitNextPlace(
        summary.sessions.filter((session) => !removed.has(sessionKey(session))),
        removed,
      ),
    };
  }

  // Worker closing while its coordinator stays open: reparent its subworkers up to that coordinator
  // immediately so they stay nested instead of popping out until the server summary arrives.
  const coordProjectId = target.coordinatorProjectId ?? '';
  const coordSessionId = target.coordinatorSessionId ?? '';
  // One that only stands in doesn't count: the worker's own coordinator is closed.
  const openCoordinator =
    target.coordinatorStandsIn !== true &&
    coordProjectId.length > 0 &&
    coordSessionId.length > 0 &&
    summary.sessions.some(
      (session) =>
        session.projectId === coordProjectId &&
        session.sessionId === coordSessionId &&
        session.status !== 'stopped' &&
        sessionKey(session) !== targetKey,
    );
  if (openCoordinator) {
    return {
      ...summary,
      sessions: summary.sessions
        .filter((session) => sessionKey(session) !== targetKey)
        .map((session) => {
          if (!isSubworkerOf(session, target)) return session;
          return hasCoordinatorFields(session)
            ? { ...session, coordinatorProjectId: coordProjectId, coordinatorSessionId: coordSessionId }
            : { ...session, leadProjectId: coordProjectId, leadSessionId: coordSessionId };
        }),
    };
  }

  // Standalone worker closing on its own: hide finished, quiet, unkept subworkers immediately.
  for (const candidate of summary.sessions) {
    if (!isSubworkerOf(candidate, target)) continue;
    const key = sessionKey(candidate);
    if (removed.has(key) || !canCascadeHide(candidate)) continue;
    const quietFinished =
      (candidate.coordinatorThreadState === 'finished' || candidate.coordinatorThreadState === 'sleeping') &&
      candidate.activity !== 'working' &&
      !candidate.isPinned &&
      !candidate.isParked &&
      !candidate.awaitingApproval &&
      (candidate.pendingQuestionCount ?? 0) === 0 &&
      (candidate.backgroundWorkDetectedAt ?? '').length === 0;
    if (quietFinished) {
      removed.add(key);
    }
  }
  return {
    ...summary,
    sessions: summary.sessions.filter((session) => !removed.has(sessionKey(session))),
  };
}

/**
 * Orders a list of session IDs bottom-up (children before their parent coordinator, lead, or
 * subworker opener) so sequential bulk closes never remove a parent before its nested children.
 */
export function orderSessionIdsChildrenFirst(
  summary: GhostexMobileSummary | null | undefined,
  sessionIds: readonly string[],
): string[] {
  if (summary === null || summary === undefined || sessionIds.length <= 1) {
    return [...sessionIds];
  }
  const byId = new Map<string, GhostexSession>();
  for (const session of summary.sessions) {
    if (!byId.has(session.sessionId)) byId.set(session.sessionId, session);
  }
  const wanted = new Set(sessionIds);
  const childrenOf = new Map<string, string[]>();
  const hasParent = new Set<string>();
  for (const id of sessionIds) {
    const session = byId.get(id);
    if (session === undefined) continue;
    const parentId =
      (session.coordinatorSessionId ?? '').length > 0
        ? session.coordinatorSessionId!
        : (session.leadSessionId ?? '').length > 0
          ? session.leadSessionId!
          : null;
    if (parentId !== null && parentId !== id && wanted.has(parentId)) {
      const list = childrenOf.get(parentId) ?? [];
      list.push(id);
      childrenOf.set(parentId, list);
      hasParent.add(id);
    }
  }
  const ordered: string[] = [];
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (id: string): void => {
    if (visited.has(id) || visiting.has(id)) return;
    visiting.add(id);
    for (const child of childrenOf.get(id) ?? []) {
      visit(child);
    }
    visiting.delete(id);
    visited.add(id);
    ordered.push(id);
  };
  for (const id of sessionIds) {
    if (!hasParent.has(id)) visit(id);
  }
  for (const id of sessionIds) {
    visit(id);
  }
  return ordered;
}

function applyChange(summary: GhostexMobileSummary, change: OptimisticInventoryChange): GhostexMobileSummary {
  switch (change.kind) {
    case 'sessionPatch':
      return {
        ...summary,
        sessions: summary.sessions.map((session) =>
          session.sessionId === change.sessionId ? { ...session, ...change.patch } : session,
        ),
      };
    case 'sessionClose':
      return applySessionClose(summary, change.sessionId, change.projectId);
    case 'sessionMove':
      return {
        ...summary,
        sessions: summary.sessions.map((session) =>
          session.sessionId === change.sessionId && session.projectId === change.projectId
            ? { ...session, movingTo: change.toProjectId }
            : session,
        ),
      };
    case 'projectRename':
      return {
        ...summary,
        projects: summary.projects.map((project) =>
          project.projectId === change.projectId ? { ...project, name: change.name } : project,
        ),
        sessions: summary.sessions.map((session) =>
          session.projectId === change.projectId ? { ...session, projectName: change.name } : session,
        ),
      };
    case 'projectHide':
      return {
        ...summary,
        projects: summary.projects.filter((project) => project.projectId !== change.projectId),
        sessions: summary.sessions.filter((session) => session.projectId !== change.projectId),
      };
    case 'projectCollections':
      return {
        ...summary,
        projectCollections: parseProjectCollections(change.state),
        projectCollectionsState: change.state,
      };
    case 'projectOrder':
      return {
        ...summary,
        workspaceGroups: {
          projectOrder: [...change.projectOrder],
          projects: summary.workspaceGroups?.projects ?? {},
        },
      };
  }
}

function changeIsConfirmed(summary: GhostexMobileSummary, change: OptimisticInventoryChange): boolean {
  switch (change.kind) {
    case 'sessionPatch': {
      const session = summary.sessions.find((entry) => entry.sessionId === change.sessionId);
      if (session === undefined) return false;
      return Object.entries(change.confirmPatch).every(([key, value]) => {
        const sent = session[key as keyof OptimisticSessionPatch];
        // The same moment, however the computer writes it.
        if (key === 'snoozedUntil' && typeof sent === 'string' && typeof value === 'string') {
          return Date.parse(sent) === Date.parse(value);
        }
        return sent === value;
      });
    }
    case 'sessionClose':
      return !summary.sessions.some(
        (session) =>
          session.sessionId === change.sessionId &&
          (change.projectId === undefined || session.projectId === change.projectId),
      );
    case 'sessionMove':
      return !summary.sessions.some(
        (session) => session.sessionId === change.sessionId && session.projectId === change.projectId,
      );
    case 'projectRename':
      return summary.projects.some((project) => project.projectId === change.projectId && project.name === change.name);
    case 'projectHide':
      return !summary.projects.some((project) => project.projectId === change.projectId);
    case 'projectCollections':
      return canonicalCollectionsState(summary.projectCollectionsState) === canonicalCollectionsState(change.state);
    case 'projectOrder':
      return arraysEqual(summary.workspaceGroups?.projectOrder ?? [], change.projectOrder);
  }
}

export function applyOptimisticMutations(
  summary: GhostexMobileSummary,
  pending: readonly PendingInventoryMutation[],
): GhostexMobileSummary {
  return pending.reduce((current, mutation) => applyChange(current, mutation.change), summary);
}

/**
 * Rebase pending mutations over a fresh server summary. In-flight mutations
 * are never reconciled against a request that may have started before their
 * command. Committed mutations get three authoritative snapshots to appear;
 * after that, server truth wins and the divergence is logged by the store.
 */
export function reconcileOptimisticMutations(
  serverSummary: GhostexMobileSummary,
  pending: PendingInventoryMutation[],
  refreshRevision: number,
): ReconciledInventory {
  let changed = false;
  const divergentMutationIds: string[] = [];
  const remaining: PendingInventoryMutation[] = [];
  const confirmedThroughIndexByResource = new Map<string, number>();

  pending.forEach((mutation, index) => {
    if (
      mutation.phase !== 'committed' ||
      mutation.confirmAfterRevision === null ||
      refreshRevision < mutation.confirmAfterRevision ||
      !changeIsConfirmed(serverSummary, mutation.change)
    ) {
      return;
    }
    confirmedThroughIndexByResource.set(optimisticChangeResourceKey(mutation.change), index);
  });

  for (let index = 0; index < pending.length; index++) {
    const mutation = pending[index];
    if (
      mutation.phase === 'inFlight' ||
      mutation.confirmAfterRevision === null ||
      refreshRevision < mutation.confirmAfterRevision
    ) {
      remaining.push(mutation);
      continue;
    }
    const confirmedThrough = confirmedThroughIndexByResource.get(optimisticChangeResourceKey(mutation.change)) ?? -1;
    if (index <= confirmedThrough) {
      changed = true;
      if (!changeIsConfirmed(serverSummary, mutation.change)) {
        divergentMutationIds.push(mutation.id);
      }
      continue;
    }
    if (changeIsConfirmed(serverSummary, mutation.change)) {
      changed = true;
      continue;
    }
    const confirmationMisses = mutation.confirmationMisses + 1;
    if (confirmationMisses >= MAX_OPTIMISTIC_CONFIRMATION_MISSES) {
      changed = true;
      divergentMutationIds.push(mutation.id);
      continue;
    }
    changed = true;
    remaining.push({ ...mutation, confirmationMisses });
  }

  const reconciledPending = changed ? remaining : pending;
  return {
    summary: applyOptimisticMutations(serverSummary, reconciledPending),
    pending: reconciledPending,
    divergentMutationIds,
  };
}
