/**
 * The id that joins the phone's timings of one socket with the computer's own of the same socket
 * (server/src/phone_net_log/timings.rs). It is random, new for every socket and means nothing elsewhere.
 */
import { netEvent } from './netlog';
import { NETLOG_ON, PHONE_NET_LOG_CAPABILITY } from './netlogOn';

/** `&netLink=<id>` for a socket's address, or nothing where timings are off or the computer keeps none. */
export function netLinkQuery(machineId: string, stream: string, capabilities: readonly string[]): string {
  if (!NETLOG_ON || !capabilities.includes(PHONE_NET_LOG_CAPABILITY)) return '';
  const link = Math.floor(Math.random() * Number.MAX_SAFE_INTEGER).toString(36);
  netEvent(machineId, 'link.id', { link, stream });
  return `&netLink=${link}`;
}
