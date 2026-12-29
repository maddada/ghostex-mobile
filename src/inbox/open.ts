/** Opens an Inbox item in its chat: a ping at what it asks, finished work just the chat. */

import { sessionDeepLink } from '../app/deepLinkHandler';
import type * as DeepLinksModule from '../app/deepLinks';
import type * as SessionShellModule from '../chat/native/sessionShell';
import { sessionChatRpc } from '../chat/rust/transport';
import { aimAskDetails } from '../notifications/pendingAskDetails';
import { machineRecordFor } from '../screens/terminal-screen/session-lookups';
import { attachSessionKey } from '../terminal/sessions';
import type { InboxItem, InboxProject } from './list';

export function openInboxItem({ machineId }: Pick<InboxProject, 'machineId'>, { sessionId, id, finished }: InboxItem): void {
  // The app's link module (with its navigation container) loads on the first item opened here: the Sessions screen
  // loads without it.
  const { openDeepLink } = require('../app/deepLinks') as typeof DeepLinksModule;
  if (!finished) aimAskDetails(attachSessionKey(machineId, sessionId), id);
  openDeepLink(sessionDeepLink({ machineId, sessionId, ...(finished ? {} : { view: 'question' as const }) }));
}

/** The chat on its own, not aimed at one of its questions: a prepared message waits in its box. */
export function openInboxChat({ machineId }: Pick<InboxProject, 'machineId'>, { sessionId }: InboxItem): void {
  const { openDeepLink } = require('../app/deepLinks') as typeof DeepLinksModule;
  openDeepLink(sessionDeepLink({ machineId, sessionId }));
}

/**
 * The chat that sent the item, where it was sent (gx-chat-core `extras/inbox_sender.rs`): a worker's that is closed is
 * listed again first, asleep, so reading it starts nothing. False when it is on another computer or gone.
 */
export async function openInboxSender(project: Pick<InboxProject, 'machineId' | 'projectId'>, item: InboxItem): Promise<boolean> {
  const { sender } = item;
  if (sender === null) return false;
  const { setChatMoment } = require('../chat/native/sessionShell') as typeof SessionShellModule;
  const { machineId } = project;
  const machine = machineRecordFor(machineId);
  if (machine === null) return false;
  let { projectId } = project;
  let { sessionId } = item;
  if (sender.thread !== null) {
    // The phone talks only to this computer.
    if (sender.thread.serverId.length > 0) return false;
    ({ projectId, sessionId } = sender.thread);
    const answer = await sessionChatRpc(machine, 'openCoordinatorThread', {
      projectId: project.projectId,
      sessionId: item.sessionId,
      threadProjectId: projectId,
      threadSessionId: sessionId,
      read: true,
    });
    if (answer.error !== null) return false;
  }
  setChatMoment(machineId, projectId, sessionId, sender.at);
  const { openDeepLink } = require('../app/deepLinks') as typeof DeepLinksModule;
  openDeepLink(sessionDeepLink({ machineId, sessionId }));
  return true;
}
