/**
 * The line under the models: the effort slider, then Mode, Context and Fast as small buttons and the
 * ⓘ that says what they and the levels do. Desktop: `model_menu/bottom_line.rs`, whose ⓘ also lists
 * the hotkeys, which a phone doesn't have.
 */

import { Pressable, Text, View } from 'react-native';

import { showAlert } from '../../../components/common/dialog/alert';
import { themedStyles, useTranscriptTheme } from '../transcript/theme';
import { EffortSlider } from './EffortSlider';
import { stepsOf } from './effortSteps';
import { Glyph, ModeGlyph } from './icons';
import { arr, isTrue, obj, str, type JsonRecord } from './json';
import type { ModelSheetMode } from './ModelMenuSheet';

export function ModelMenuLine({
  effort,
  context,
  fast,
  mode,
  disabled,
  sessionScope,
  canRefresh,
  onEffort,
  onActivate,
  onMode,
}: {
  /** The core's Reasoning setting, following the highlighted row. */
  effort: JsonRecord | undefined;
  context: JsonRecord | undefined;
  fast: JsonRecord | undefined;
  mode: ModelSheetMode | null;
  /** The whole picker waits (`modelMenu.disabled`). */
  disabled: boolean;
  /** A long press on Context or Fast is desktop's right-click, only where the agent tells the two scopes apart. */
  sessionScope: boolean;
  canRefresh: boolean;
  onEffort: (value: string) => void;
  onActivate: (setting: JsonRecord, secondary: boolean) => void;
  onMode: () => void;
}) {
  const styles = useStyles();
  const P = useTranscriptTheme();
  const steps = stepsOf(effort?.choices);
  const current = arr(effort?.choices).findIndex((choice) => isTrue(obj(choice), 'selected'));
  const button = (setting: JsonRecord, on: boolean, child: React.ReactNode) => {
    const off = disabled || isTrue(setting, 'disabled');
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${str(setting, 'label')}: ${str(setting, 'valueLabel')}`}
        accessibilityState={{ disabled: off, selected: on }}
        disabled={off}
        onPress={() => onActivate(setting, false)}
        {...(sessionScope ? { onLongPress: () => onActivate(setting, true) } : {})}
        style={({ pressed }) => [styles.button, pressed ? styles.lit : null, off ? styles.off : null]}
      >
        {child}
      </Pressable>
    );
  };
  const help = () => {
    const icons = [
      mode ? 'Mode: what it may do without asking' : '',
      fast ? 'Fast: quicker answers, on or off' : '',
      'Star: keeps it under the star tab',
      canRefresh ? 'Arrows: fetch latest models' : '',
    ];
    const levels = steps.filter((step) => step.note).map((step) => `${step.label}: ${step.note}`);
    showAlert(
      'Effort and icons',
      [[str(effort ?? null, 'intro')], levels, icons, [str(fast ?? null, 'hint')]]
        .map((part) => part.filter(Boolean).join('\n'))
        .filter(Boolean)
        .join('\n\n'),
    );
  };
  const fastOn = fast !== undefined && str(fast, 'valueLabel') === 'On';
  return (
    <View style={styles.area}>
      <View style={styles.line}>
        <EffortSlider
          steps={steps}
          current={current}
          none={(effort ? str(effort, 'valueLabel') : '') || 'Default'}
          disabled={disabled || effort === undefined || isTrue(effort, 'disabled')}
          onSet={(index) => {
            const step = steps[index];
            if (step !== undefined) onEffort(step.value);
          }}
          onBlocked={(index) => {
            const step = steps[index];
            if (step !== undefined) showAlert(step.label, step.unavailable);
          }}
        />
        {mode ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={mode.label.length > 0 ? `Mode: ${mode.label}` : 'Mode'}
            onPress={onMode}
            style={({ pressed }) => [styles.button, pressed ? styles.lit : null]}
          >
            <ModeGlyph mode={mode.look.mode} color={mode.look.color} />
          </Pressable>
        ) : null}
        {context
          ? button(
              context,
              false,
              <Text style={styles.value} numberOfLines={1}>
                {str(context, 'valueLabel')}
              </Text>,
            )
          : null}
        {fast ? button(fast, fastOn, <Glyph name="bolt" size={18} color={fastOn ? P.primary : P.ink(0.64)} />) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="About effort and the icons"
          onPress={help}
          style={({ pressed }) => [styles.button, pressed ? styles.lit : null]}
        >
          <Glyph name="info-circle" size={18} color={P.ink(0.64)} />
        </Pressable>
      </View>
      {mode && mode.note.length > 0 ? <Text style={styles.note}>{mode.note}</Text> : null}
    </View>
  );
}

const useStyles = themedStyles((P) => ({
  area: { borderTopWidth: 1, borderTopColor: P.ink(0.08), paddingLeft: 14, paddingRight: 6, paddingVertical: 4 },
  line: { flexDirection: 'row', alignItems: 'center', minHeight: 44 },
  button: {
    minWidth: 38,
    height: 44,
    paddingHorizontal: 6,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  lit: { backgroundColor: P.ink(0.11) },
  off: { opacity: 0.42 },
  value: { color: P.menuForeground, fontSize: 14, fontWeight: '500' },
  note: { color: P.ink(0.64), fontSize: 12.5, paddingBottom: 6 },
}));
