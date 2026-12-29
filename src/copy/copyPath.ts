import { localized } from '../i18n';
import { fill } from '../i18n/fill';

/**
 * Copy Path's words. Every file and folder the phone names is on a computer, never on the phone.
 *
 * CDXC:RemoteMachines 2026-12-28 DECISION:
 * User: "when i copy path, say copy path on m7-arch so i know it's not path on my current machine". The row or button
 * and the notice after copying name the computer; what is copied is the plain path.
 * SEE-ALSO: packages/gx-core/src/copy_path.rs in the Ghostex repository (the desktop's).
 */
export const CopyPathCopy = localized({
  row: (computer: string) => fill('Copy Path on {computer}', { computer }),
  button: (computer: string) => fill('Copy path on {computer}', { computer }),
  copied: (computer: string) => fill('Copied path on {computer}', { computer }),
} as const);
