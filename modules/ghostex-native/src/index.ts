import GhostexNativeModule from './GhostexNativeModule';
import { withConnectionSlots } from './connectionSlots';

/** The native module; a computer's id means the connection it has now, whichever slot that is in. */
export const GhostexNative = withConnectionSlots(GhostexNativeModule);
export { default as GhostexTerminalView } from './GhostexTerminalView';
export { default as GhostexSelectionMenuView } from './GhostexSelectionMenuView';
export { default as GhostexImageIntakeView } from './GhostexImageIntakeView';
export { default as GhostexHardwareKeyView } from './GhostexHardwareKeyView';
export * from './GhostexNative.types';
