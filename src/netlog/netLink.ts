/**
 * The id that joins the phone's timings of one socket or question with the computer's own of the same one
 * (server/src/phone_net_log/timings.rs). It is random, new every time and means nothing elsewhere.
 */
import { netEvent } from './netlog';
import { NETLOG_ON, PHONE_NET_LOG_CAPABILITY } from './netlogOn';

function newLink(machineId: string, stream: string): string {
  const link = Math.floor(Math.random() * Number.MAX_SAFE_INTEGER).toString(36);
  netEvent(machineId, 'link.id', { link, stream });
  return link;
}

/** `netLink=<id>` for an address's query, or nothing where timings are off or the computer keeps none. */
export function netLinkParam(machineId: string, stream: string, capabilities: readonly string[]): string {
  if (!NETLOG_ON || !capabilities.includes(PHONE_NET_LOG_CAPABILITY)) return '';
  return `netLink=${newLink(machineId, stream)}`;
}

/** The same behind an address that has a query already. */
export function netLinkQuery(machineId: string, stream: string, capabilities: readonly string[]): string {
  const param = netLinkParam(machineId, stream, capabilities);
  return param === '' ? '' : `&${param}`;
}

/**
 * For `ghostex server endpoint`, which is asked before the phone knows what the computer can do: every version of that
 * command passes over a flag it doesn't know.
 */
export function netLinkFlag(machineId: string): string {
  return NETLOG_ON ? ` --net-link=${newLink(machineId, 'endpoint')}` : '';
}
