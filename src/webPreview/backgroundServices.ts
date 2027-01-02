/**
 * What listens on a computer without the person having started it: Ghostex's own programs and the system's. The Web
 * Preview's list leaves these out until they are searched for.
 */

import type { RemoteListeningPort } from './ports';

/** Ghostex's programs by the start of their name: the app and its helpers, its server, sessions and connections. */
const OWN = ['ghostex', 'gxserver', 'tailcat', 'zmx', 'wmx'];
/** The ports Ghostex's server takes (`isPortShareBlocked` in src/sharing/api.ts refuses the same ones). */
const OWN_PORTS = { first: 58744, last: 58760 };

/** macOS, Linux and Windows services by the start of their name. */
const SYSTEM = [
  'airplay',
  'apsd',
  'avahi',
  'chronyd',
  'controlce',
  'cupsd',
  'dnsmasq',
  'identityservicesd',
  'launchd',
  'mdnsresponder',
  'netbiosd',
  'networkmanager',
  'nmbd',
  'rapportd',
  'remoted',
  'rpc.',
  'rpcbind',
  'sharingd',
  'siriactionsd',
  'smbd',
  'sshd',
  'svchost',
  'systemd',
  'tailscale',
];
/** System programs whose whole name is an ordinary word. */
const SYSTEM_WHOLE = new Set(['lsass', 'services', 'spoolsv', 'system', 'wininit']);
/** SSH, DNS, Kerberos, RPC, file sharing and printing: a listener there is the system's even when it has no name. */
const SYSTEM_PORTS = new Set([22, 53, 88, 111, 135, 139, 445, 631, 5353]);

export function isBackgroundService(entry: RemoteListeningPort, answersWithPage: boolean): boolean {
  if (SYSTEM_PORTS.has(entry.port) || (entry.port >= OWN_PORTS.first && entry.port <= OWN_PORTS.last)) return true;
  // A path and Windows' ending say nothing about whose program it is.
  const name = (entry.command ?? '').toLowerCase().split(/[\\/]/).pop()!.replace(/\.exe$/, '');
  // Without a name Linux means another account's program, and below 1024 that is the system's.
  if (name.length === 0) return entry.port < 1024 && !answersWithPage;
  // `ghostex web` is a page somebody started to look at.
  if (name === 'ghostex' && answersWithPage) return false;
  return SYSTEM_WHOLE.has(name) || [...OWN, ...SYSTEM].some((start) => name.startsWith(start));
}
