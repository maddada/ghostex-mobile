/**
 * "Ghostex in one minute" as a bottom sheet, shown once after the first computer is added.
 *
 * Adding a computer to a phone that had none leaves a mark (`tourPending.ts`, set by the machines
 * store's `addMachine`); the sessions screen shows the sheet the next time it may present
 * one and clears the mark at once, so it shows a single time. Phones that already had a computer
 * never get the mark, so an update never shows it. Settings keeps it as a page (`TourPage`).
 *
 * It never overlaps the Native mode or Coordinators v2 announcements: the sessions screen holds the
 * tour back while either is checking a computer or showing (`canPresent`), and holds them back
 * while the tour is open (`onOpenChange`), as the desktop's tour waits for what setup opened.
 *
 * CDXC:ExplainGhostex 2026-12-08 DECISION:
 * Q833 "Show it once": the phone shows the tour once after its first computer is added, then only
 * from Settings. JavaScript only, so it ships over the air.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { GhostexTourCopy } from '../../copy/tour';
import { useAppearance, type Appearance } from '../../theme/useAppearance';
import BottomSheet from '../common/BottomSheet';
import { GhostexTourRows } from '../tour/GhostexTour';
import { queueGhostexTour, takeGhostexTourPending } from '../tour/tourPending';

/** How long `canPresent` stays true before the tour looks for its mark. */
const SETTLE_MS = 1000;

export function GhostexTourSheet({
  canPresent,
  onOpenChange,
}: {
  /** The screen is focused, nothing else is open, and no announcement sheet is checking or showing. */
  canPresent: boolean;
  /** Whether the tour is open, so the announcement sheets wait for it to close. */
  onOpenChange?: (open: boolean) => void;
}) {
  const appearance = useAppearance();
  const styles = useMemo(() => createStyles(appearance), [appearance]);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    onOpenChange?.(visible);
  }, [visible, onOpenChange]);

  useEffect(() => {
    if (!canPresent || visible) return;
    let cancelled = false;
    // An announcement sheet that starts checking in the same moment says so a render or two later;
    // waiting a moment first lets that hold the tour back before it reads its mark.
    const timer = setTimeout(() => {
      void takeGhostexTourPending().then((pending) => {
        if (!pending) return;
        // Another sheet took the screen meanwhile: keep the mark for the next chance.
        if (cancelled) queueGhostexTour();
        else setVisible(true);
      });
    }, SETTLE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [canPresent, visible]);

  const dismiss = useCallback(() => setVisible(false), []);

  return (
    <BottomSheet visible={visible} onClose={dismiss}>
      <View style={styles.wrap}>
        <View style={styles.head}>
          <Text style={styles.title}>{GhostexTourCopy.title}</Text>
          <Text style={styles.subtitle}>{GhostexTourCopy.subtitle}</Text>
        </View>
        <GhostexTourRows />
        <Pressable
          onPress={dismiss}
          accessibilityRole="button"
          style={({ pressed }) => [styles.done, pressed ? styles.donePressed : null]}
        >
          <Text style={styles.doneLabel}>{GhostexTourCopy.done}</Text>
        </Pressable>
      </View>
    </BottomSheet>
  );
}

const createStyles = (appearance: Appearance) =>
  StyleSheet.create({
    wrap: {
      gap: 12,
      paddingTop: 2,
    },
    head: {
      gap: 2,
    },
    title: {
      fontSize: 18,
      fontWeight: '600',
      color: appearance.foreground,
    },
    subtitle: {
      fontSize: 13.5,
      color: appearance.muted,
    },
    done: {
      height: 42,
      borderRadius: 10,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: appearance.primaryFill,
    },
    donePressed: {
      backgroundColor: appearance.primaryFillPressed,
    },
    doneLabel: {
      fontSize: 14,
      fontWeight: '600',
      color: appearance.foreground,
    },
  });
