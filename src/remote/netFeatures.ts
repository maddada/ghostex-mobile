import { GhostexNative, type NetFeature } from '../../modules/ghostex-native/src';

let known: ReadonlySet<NetFeature> | null = null;

/** Whether this app build's native side has `feature`; false in every app before 15.2. */
export function hasNetFeature(feature: NetFeature): boolean {
  if (known === null) {
    try {
      known = new Set(GhostexNative.netFeatures?.() ?? []);
    } catch {
      known = new Set();
    }
  }
  return known.has(feature);
}
