/**
 * `feature.used` pings for Ghostex features the computer cannot see the phone use. gxserver accepts
 * only its `CLIENT_FEATURE_ACTIONS` pairs from a client (`server/src/telemetry/taxonomy.rs`), the
 * same pairs the desktop sends (`record_gpui_feature_used_telemetry` in
 * `apps/desktop/src/app/helpers/telemetry.rs`); nothing else (no prompt text, title or id) is sent.
 *
 * CDXC:Telemetry 2026-12-07 WHY: HTTP only (no CLI fallback): no `ghostex` verb carries this event,
 * and a computer whose gxserver predates `feature.used` drops it silently, so an older computer
 * just counts nothing.
 */

import { isDemoMachine } from '../demo/identity';
import type { MachineConnectionTarget } from '../machines/credentials';
import { isMobileAnalyticsAllowed } from './privacy';
import { sendMobileClientEvent } from './recordEvent';

/** The `(feature, action)` pairs gxserver takes from a phone. */
type ClientFeatureAction = { feature: 'saved_prompt'; action: 'used' };

function reportFeatureUsed(machine: MachineConnectionTarget, { feature, action }: ClientFeatureAction): void {
  if (isDemoMachine(machine) || !isMobileAnalyticsAllowed(machine.id)) return;
  void sendMobileClientEvent(
    machine,
    { event: 'feature.used', properties: { feature, action, client: 'mobile' } },
    null,
  ).catch(() => undefined);
}

/** A saved prompt was put in the chat box from the Saved prompts sheet. Never throws. */
export function reportSavedPromptUsed(machine: MachineConnectionTarget): void {
  reportFeatureUsed(machine, { feature: 'saved_prompt', action: 'used' });
}
