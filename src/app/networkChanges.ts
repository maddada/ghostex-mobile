/**
 * Whether this app build reports network changes: Android always, iOS from the build that has
 * `emitsNetworkChanges` (an older iOS build declares no such event).
 *
 * CDXC:RemoteMachines 2026-11-07 WHY: an iPhone that moved from Wi-Fi to cellular said nothing, so its
 * stalled Easy Connect tunnel was found only by a timed-out request, 10 to 25 s later (#490).
 */
export function networkChangesHeard(os: string, native: { emitsNetworkChanges?(): boolean }): boolean {
  if (os === 'android') return true;
  if (os !== 'ios' || typeof native.emitsNetworkChanges !== 'function') return false;
  try {
    return native.emitsNetworkChanges() === true;
  } catch {
    return false;
  }
}

/**
 * How long Android's report of the network the phone started on may take. Waited for with a timer: while the script is
 * busy that waits in line behind the report, so a report after it is of a network that came up later.
 */
export const START_REPORT_MS = 2_500;

/**
 * Whether the first `onNetworkChanged` can only tell which network the phone is on.
 *
 * CDXC:RemoteMachines 2026-12-26 WHY: Android names every network that is up as soon as the app listens, and the app
 * module sends that on 750 ms later as a change. Taken for one, it threw away each computer's first connection half made
 * and dialled again, at every start; over Easy Connect that lost the whole first dial. iOS leaves its first report out.
 */
export function reportsNetworkAtStart(os: string, namesNetwork: boolean): boolean {
  // The build that can name the network (`networkKind`) reports only real changes, at once.
  return os === 'android' && !namesNetwork;
}
