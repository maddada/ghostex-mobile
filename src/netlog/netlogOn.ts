/**
 * Whether this app keeps its connection timings (netlog.ts) and hands them to the person's own computers.
 *
 * CDXC:RemoteMachines 2026-12-30 WHY: only the separate test app (tooling/release-mobile/android-net-test.sh) does. The
 * installed app's own id decides, not a build value: the JavaScript is the same in every app and also arrives over the
 * air, so a value in it could turn this on for everyone, and one in app.config.js would change the version that decides
 * which phones take an update.
 */
import * as Application from 'expo-application';

export const NETLOG_ON: boolean =
  typeof Application.applicationId === 'string' && Application.applicationId.endsWith('.nettest');

/** The computer keeps a paired phone's timings and times sockets opened with `netLink=<id>`. */
export const PHONE_NET_LOG_CAPABILITY = 'phoneNetLog';
