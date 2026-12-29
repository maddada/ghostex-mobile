/**
 * State machine behind the Scan code screen. Every barcode and every pasted
 * string goes through `readPairingCode`; the user never picks a code type.
 *
 * Every code that reads stops at the question screen first (PairingConfirmView): nothing is sent, saved or opened
 * until the person says it is their computer and passes the phone's own check (`confirmCode`). A computer the phone
 * isn't paired with yet then asks whether to sync settings with it (PairingSyncView). After that:
 *
 * - easyConnect → the waiting screen (`pairEasyConnect`: "Reaching…", then the
 *   three words), then Sessions and a ready chat on it; a failure stays on its own screen until the
 *   person picks Scan again or Paste a code.
 * - tailscale → freeze, then the password sheet; "Save and connect" saves the
 *   machine with the password in the secure keystore, then Sessions.
 * - legacyAddress → the Easy Connect form, prefilled with the address (the
 *   documented Advanced route: name and user are typed there).
 * - anything else → red toast, keep scanning.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import * as Haptics from 'expo-haptics';

import { PairingConfirmCopy, ScanCopy } from '../../copy';
import { useOpenSessionsAfterPairing } from '../../machines/justPaired';
import { alreadyPairedWith, pairEasyConnect, type EasyConnectPairingResult } from '../../machines/pairing';
import { tailscaleCodeAddress, type EasyConnectCode, type TailscaleCode } from '../../machines/pairingCodes';
import { useMachinesStore } from '../../machines/store';
import type { RootStackParamList } from '../../navigation/types';
import type { ScanFailure } from './pairingFailure';
import { checkOwner } from '../../security/ownerCheck';
import { computerInCode, type ConfirmableCode } from './codeComputer';
import type { ConfirmProblem } from './PairingConfirmView';
import { readScan } from './readScan';

export type ScanPhase =
  | { kind: 'scanning' }
  /** A code was read and waits for the person's yes; `checking` while the phone's own prompt is up, `fromLink` when a link brought it. */
  | {
      kind: 'confirm';
      code: ConfirmableCode;
      checking: boolean;
      problem: ConfirmProblem | null;
      unchecked: boolean;
      fromLink: boolean;
    }
  /** The phone checked that it is them, and the computer is a new one: "Sync settings with this computer?". */
  | { kind: 'sync'; code: ConfirmableCode }
  /** `pin` (or legacy `words`): the phone is Pending and this PIN must match the computer's. */
  | { kind: 'pairing'; code: EasyConnectCode; pin?: string; words?: string[]; giveUpAtMs?: number }
  | { kind: 'tailscale'; code: TailscaleCode; syncsSettings: boolean }
  /** A pairing that did not finish: its screen stays until Scan again or Paste a code. */
  | { kind: 'failed'; failure: ScanFailure };

export type ScanToast = { tone: 'error' | 'ok'; title: string; detail?: string };

export type ScanSheet = 'none' | 'paste' | 'wontScan';

const TOAST_MS = 3500;
/** The camera re-reads the same foreign QR many times a second; one toast per code. */
const REPEAT_REJECT_MS = 4000;
/**
 * A phone with nothing to check with (`unavailable`, never a cancelled or failed check) may connect after a second
 * question. False: it can't connect until it has a screen lock.
 */
const CONNECTS_UNCHECKED = true;
/** The second question's button sits where the first one's was; a double tap must not answer both. */
const SECOND_TAP_AFTER_MS = 800;

type ScanNavigation = NativeStackNavigationProp<RootStackParamList, 'ScanCode'>;

export function useScanController(
  navigation: ScanNavigation,
  rePairMachineId: string | null,
  initialSheet: ScanSheet = 'none',
) {
  const [phase, setPhase] = useState<ScanPhase>({ kind: 'scanning' });
  const [toast, setToast] = useState<ScanToast | null>(null);
  const [sheet, setSheet] = useState<ScanSheet>(initialSheet);
  const [tailscaleBusy, setTailscaleBusy] = useState(false);
  const [tailscaleError, setTailscaleError] = useState<string | null>(null);
  const phaseRef = useRef<ScanPhase>(phase);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastRejected = useRef<{ payload: string; at: number } | null>(null);
  const mounted = useRef(true);
  const pairingAbort = useRef<AbortController | null>(null);
  const uncheckedAskedAt = useRef(0);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (toastTimer.current !== null) clearTimeout(toastTimer.current);
      // Leaving the screen stops a Pending phone from waiting on.
      pairingAbort.current?.abort();
    };
  }, []);

  const movePhase = useCallback((next: ScanPhase): void => {
    phaseRef.current = next;
    setPhase(next);
  }, []);

  const showToast = useCallback((next: ScanToast): void => {
    if (toastTimer.current !== null) clearTimeout(toastTimer.current);
    setToast(next);
    toastTimer.current = setTimeout(() => {
      toastTimer.current = null;
      if (mounted.current) setToast(null);
    }, TOAST_MS);
  }, []);

  const haptic = (type: Haptics.NotificationFeedbackType): void => {
    void Haptics.notificationAsync(type).catch(() => undefined);
  };

  // A computer paired again (rePairMachineId) lands on Sessions; a new one goes on to a ready chat (justPaired.ts).
  const finish = useOpenSessionsAfterPairing(navigation, { landInChat: rePairMachineId === null });

  const runEasyConnect = useCallback(
    async (code: EasyConnectCode, syncsSettings: boolean | undefined): Promise<void> => {
      movePhase({ kind: 'pairing', code });
      let result: EasyConnectPairingResult;
      const abort = new AbortController();
      pairingAbort.current = abort;
      try {
        result = await pairEasyConnect(code, {
          rePairMachineId: rePairMachineId ?? undefined,
          syncsSettings,
          signal: abort.signal,
          onPending: ({ pin, words, giveUpAtMs }) => {
            if (mounted.current && !abort.signal.aborted) movePhase({ kind: 'pairing', code, pin, words, giveUpAtMs });
          },
        });
      } catch (error) {
        // pairEasyConnect maps its own failures, but `finish`/store writes outside
        // it can still throw; the scanner must never stay frozen on "Pairing…".
        result = {
          ok: false,
          reason: 'rejected',
          message: error instanceof Error ? error.message : String(error),
        };
      }
      if (pairingAbort.current === abort) pairingAbort.current = null;
      if (!mounted.current) return;
      if (result.ok) {
        finish(result.machine.id);
        return;
      }
      if (result.reason === 'cancelled') {
        movePhase({ kind: 'scanning' });
        return;
      }
      haptic(Haptics.NotificationFeedbackType.Error);
      movePhase({
        kind: 'failed',
        failure: { reason: result.reason, message: result.message, computer: code.name, waitedMs: result.waitedMs },
      });
    },
    [finish, movePhase, rePairMachineId],
  );

  /** An already-decoded code (from the camera, a link or the paste sheet): ask about it before anything else. */
  const routeCode = useCallback(
    (parsed: ConfirmableCode, fromLink = false): void => {
      if (phaseRef.current.kind !== 'scanning') return;
      setSheet('none');
      haptic(Haptics.NotificationFeedbackType.Success);
      movePhase({ kind: 'confirm', code: parsed, checking: false, problem: null, unchecked: false, fromLink });
    },
    [movePhase],
  );

  /** The person said yes to this code and the phone checked that it is them; no `syncsSettings` when it wasn't asked. */
  const startWithCode = useCallback(
    (parsed: ConfirmableCode, syncsSettings?: boolean): void => {
      if (parsed.kind === 'easyConnect') {
        void runEasyConnect(parsed.code, syncsSettings);
      } else if (parsed.kind === 'tailscale') {
        setTailscaleError(null);
        movePhase({ kind: 'tailscale', code: parsed.code, syncsSettings: syncsSettings === true });
      } else {
        movePhase({ kind: 'scanning' });
        navigation.navigate({
          name: 'MachineForm',
          params: { tailcatToken: parsed.address },
          merge: true,
        });
      }
    },
    [movePhase, navigation, runEasyConnect],
  );

  /**
   * "Yes, connect" on the question screen: the phone's own prompt, then the code is used. A phone with nothing to
   * check with is asked once more; that answer checks again, in case it has a screen lock by then.
   */
  const confirmCode = useCallback(async (): Promise<void> => {
    const asked = phaseRef.current;
    if (asked.kind !== 'confirm' || asked.checking) return;
    if (asked.unchecked && Date.now() - uncheckedAskedAt.current < SECOND_TAP_AFTER_MS) return;
    const { code } = asked;
    const checking: ScanPhase = { ...asked, checking: true, problem: null };
    movePhase(checking);
    const result = await checkOwner(PairingConfirmCopy.reason(computerInCode(code).name)).catch(
      () => 'notConfirmed' as const,
    );
    const mayConnect = result === 'passed' || (CONNECTS_UNCHECKED && result === 'unavailable' && asked.unchecked);
    // A bare address goes on to the computer form, which asks about sync itself when it saves.
    const asksSync =
      mayConnect &&
      code.kind !== 'legacyAddress' &&
      !(
        code.kind === 'easyConnect' && (await alreadyPairedWith(code.code.address, rePairMachineId).catch(() => false))
      );
    // Only the question this prompt was shown for may go on.
    if (!mounted.current || phaseRef.current !== checking) return;
    if (mayConnect) {
      if (asksSync) movePhase({ kind: 'sync', code });
      else startWithCode(code);
      return;
    }
    haptic(Haptics.NotificationFeedbackType.Warning);
    const unchecked = CONNECTS_UNCHECKED && result === 'unavailable';
    if (unchecked) uncheckedAskedAt.current = Date.now();
    movePhase({ ...asked, checking: false, problem: unchecked ? null : result, unchecked });
  }, [movePhase, rePairMachineId, startWithCode]);

  /** The answer to "Sync settings with this computer?": pairing goes on either way. */
  const answerSync = useCallback(
    (syncs: boolean): void => {
      if (phaseRef.current.kind === 'sync') startWithCode(phaseRef.current.code, syncs);
    },
    [startWithCode],
  );

  /** "No, not mine": the code is dropped. */
  const declineCode = useCallback((): void => {
    if (phaseRef.current.kind === 'confirm' && !phaseRef.current.checking) movePhase({ kind: 'scanning' });
  }, [movePhase]);

  /**
   * Route a barcode's payloads (the scanner's raw text first, then its display text); a code
   * none of them reads as shows the red toast and scanning continues.
   */
  const takePayloads = useCallback(
    (payloads: (string | undefined)[], fromLink: boolean): void => {
      if (phaseRef.current.kind !== 'scanning') return;
      const read = readScan(payloads);
      if (read.kind === 'rejected') {
        const now = Date.now();
        const last = lastRejected.current;
        if (last === null || last.payload !== read.payload || now - last.at > REPEAT_REJECT_MS) {
          lastRejected.current = { payload: read.payload, at: now };
          haptic(Haptics.NotificationFeedbackType.Warning);
          // A Ghostex code this build cannot read comes from a newer computer: say to update,
          // not that it is foreign (a 10.32 phone said "not a Ghostex code" to 10.33's link).
          showToast({ tone: 'error', ...(read.outdated ? ScanCopy.outdated : ScanCopy.rejected) });
        }
        return;
      }
      routeCode(read.parsed, fromLink);
    },
    [routeCode, showToast],
  );
  const handlePayload = useCallback(
    (...payloads: (string | undefined)[]): void => takePayloads(payloads, false),
    [takePayloads],
  );
  /** A pairing link that opened the app (the phone's own camera, or another app). */
  const handleLink = useCallback((payload: string): void => takePayloads([payload], true), [takePayloads]);

  const saveTailscale = useCallback(
    async (password: string): Promise<void> => {
      const current = phaseRef.current;
      if (current.kind !== 'tailscale' || tailscaleBusy) return;
      setTailscaleBusy(true);
      setTailscaleError(null);
      const { code, syncsSettings } = current;
      try {
        const result = await useMachinesStore.getState().addMachine({
          name: code.name,
          host: tailscaleCodeAddress(code),
          username: code.user,
          port: code.port,
          savePassword: true,
          password,
          transport: 'ssh',
          syncsSettings,
        });
        if (!mounted.current) return;
        setTailscaleBusy(false);
        if (result.ok) {
          finish(result.machine.id);
          return;
        }
        const detail = Object.values(result.errors).filter((line) => line !== result.errors.general);
        setTailscaleError(detail.length > 0 ? detail.join(' ') : result.errors.general);
      } catch (error) {
        // The secure store can refuse to write (e.g. a missing keychain entitlement);
        // the sheet must show that text and let the user try again, not spin forever.
        if (!mounted.current) return;
        setTailscaleBusy(false);
        setTailscaleError(error instanceof Error ? error.message : String(error));
      }
    },
    [finish, tailscaleBusy],
  );

  /** Leave a failure's screen for the scanner, or for the scanner's paste sheet. */
  const scanAgain = useCallback((): void => movePhase({ kind: 'scanning' }), [movePhase]);
  const pasteAfterFailure = useCallback((): void => {
    movePhase({ kind: 'scanning' });
    setSheet('paste');
  }, [movePhase]);

  /** Stop waiting as Pending; the computer's request is taken back (`takeRequestBack` in machines/pairing.ts). */
  const cancelPairing = useCallback((): void => {
    pairingAbort.current?.abort();
  }, []);

  const dismissTailscale = useCallback((): void => {
    if (tailscaleBusy) return;
    setTailscaleError(null);
    movePhase({ kind: 'scanning' });
  }, [movePhase, tailscaleBusy]);

  return {
    phase,
    toast,
    sheet,
    setSheet,
    handlePayload,
    handleLink,
    routeCode,
    confirmCode,
    answerSync,
    declineCode,
    tailscaleBusy,
    tailscaleError,
    saveTailscale,
    dismissTailscale,
    cancelPairing,
    scanAgain,
    pasteAfterFailure,
  };
}
