/**
 * The sheet that chooses the model: what the plan has, then the paid ones from the cheapest, each with where it comes
 * from and its price for what is asked now. The search also takes any provider:model, and the last row changes the
 * model that steps in when the first one fails.
 */

import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { Glyph } from '../chat/native/cards/icons';
import { AppSwitch } from '../components/common/AppSwitch';
import BottomSheet from '../components/common/BottomSheet';
import { useSheetMount } from '../components/common/useSheetMount';
import { DialogTitle } from '../components/common/dialog/DialogParts';
import { SwitchRow } from '../components/common/SwitchRow';
import { MediaGenCopy } from '../copy/mediaGen';
import { useAppearance, type Appearance } from '../theme/useAppearance';
import type { MediaCatalogModel } from './api';

export type MediaModels = {
  choices: readonly MediaCatalogModel[];
  /** The model that will be used, as `provider:model`; empty while none is chosen. */
  spec: string;
  label: string;
  price: (model: MediaCatalogModel) => string;
  onPick: (spec: string) => void;
  /** The model that steps in when the first one fails; `spec` is empty without one. */
  second: { spec: string; label: string; onPick: (spec: string) => void };
  /** Present while the computer has no usual model for this kind: whether to keep the picked one as that. */
  everyTime?: { on: boolean; onChange: (on: boolean) => void };
};

/** "FLUX.2 Pro (OpenRouter)" as its name and where it comes from. */
export function nameAndSource(label: string): [string, string] {
  const at = label.lastIndexOf(' (');
  return at < 0 ? [label, ''] : [label.slice(0, at), label.slice(at + 2, -1).replace(/ worker$/, '')];
}

export default function ModelSheet(props: { visible: boolean; onClose: () => void; models: MediaModels }) {
  const { mounted, done } = useSheetMount(props.visible);
  if (!mounted) return null;
  return <ModelSheetBody {...props} onClosed={done} />;
}

function ModelSheetBody({
  visible,
  onClose,
  onClosed,
  models,
}: {
  visible: boolean;
  onClose: () => void;
  onClosed: () => void;
  models: MediaModels;
}) {
  const appearance = useAppearance();
  const styles = useMemo(() => createStyles(appearance), [appearance]);
  const [typed, setTyped] = useState('');
  const [picksSecond, setPicksSecond] = useState(false);
  const close = () => {
    setTyped('');
    setPicksSecond(false);
    onClose();
  };
  const pick = (spec: string) => {
    if (picksSecond) models.second.onPick(spec);
    else models.onPick(spec);
    close();
  };

  const wanted = typed.trim().toLowerCase();
  const found = models.choices.filter(
    (model) =>
      (!picksSecond || model.spec !== models.spec) &&
      (model.label.toLowerCase().includes(wanted) || model.spec.toLowerCase().includes(wanted)),
  );
  const cost = (model: MediaCatalogModel) =>
    model.priceIsAGuess === true ? Number.MAX_VALUE : (model.estCostUsd ?? model.estCostPerSecUsd ?? Number.MAX_VALUE);
  const groups = [
    { title: MediaGenCopy.inYourPlan, list: found.filter((model) => model.includedInPlan) },
    {
      title: MediaGenCopy.paidEachTime,
      list: found.filter((model) => !model.includedInPlan).sort((a, b) => cost(a) - cost(b)),
    },
  ].filter((group) => group.list.length > 0);
  const chosen = picksSecond ? models.second.spec : models.spec;
  const typedSpec = typed.trim();
  const isNew = /^[^:\s]+:\S/.test(typedSpec) && !models.choices.some((model) => model.spec === typedSpec);

  return (
    <BottomSheet visible={visible} onClose={close} onClosed={onClosed}>
      <DialogTitle>{picksSecond ? MediaGenCopy.chooseSecond : MediaGenCopy.chooseModel}</DialogTitle>
      <TextInput
        style={styles.search}
        value={typed}
        onChangeText={setTyped}
        placeholder={MediaGenCopy.searchModel}
        placeholderTextColor={appearance.muted}
        accessibilityLabel={MediaGenCopy.searchModel}
        autoCapitalize="none"
        autoCorrect={false}
      />
      {isNew ? (
        <Row
          styles={styles}
          appearance={appearance}
          name={MediaGenCopy.useModel(typedSpec)}
          detail={MediaGenCopy.priceUnknown}
          onPress={() => pick(typedSpec)}
        />
      ) : groups.length === 0 ? (
        <Text style={styles.nothing}>{MediaGenCopy.noModelFound}</Text>
      ) : null}
      {groups.map(({ title, list }) => (
        <View key={title}>
          <Text style={styles.heading}>{title}</Text>
          {list.map((model) => {
            const [name, source] = nameAndSource(model.label);
            return (
              <Row
                key={model.spec}
                styles={styles}
                appearance={appearance}
                name={name}
                detail={source}
                price={model.includedInPlan ? undefined : models.price(model)}
                on={model.spec === chosen}
                onPress={() => pick(model.spec)}
              />
            );
          })}
        </View>
      ))}
      <View style={styles.line} />
      {picksSecond ? (
        <Row
          styles={styles}
          appearance={appearance}
          name={MediaGenCopy.noSecond}
          on={models.second.spec.length === 0}
          onPress={() => pick('')}
        />
      ) : (
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            setTyped('');
            setPicksSecond(true);
          }}
          style={({ pressed }) => [styles.row, pressed && styles.rowOn]}
        >
          <Text style={[styles.name, styles.words]}>{MediaGenCopy.ifItFails}</Text>
          <Text style={[styles.detail, styles.second]} numberOfLines={1}>
            {models.second.spec.length === 0 ? MediaGenCopy.none : nameAndSource(models.second.label)[0]}
          </Text>
          <Glyph name="chevron-right" size={16} color={appearance.muted} />
        </Pressable>
      )}
      {picksSecond || models.everyTime === undefined ? null : (
        <SwitchRow
          value={models.everyTime.on}
          onValueChange={models.everyTime.onChange}
          label={MediaGenCopy.everyTime}
          style={styles.everyTime}
        >
          <Text style={[styles.name, styles.words]}>{MediaGenCopy.everyTime}</Text>
          <AppSwitch value={models.everyTime.on} onValueChange={models.everyTime.onChange} />
        </SwitchRow>
      )}
    </BottomSheet>
  );
}

function Row({
  styles,
  appearance,
  name,
  detail,
  price,
  on = false,
  onPress,
}: {
  styles: ReturnType<typeof createStyles>;
  appearance: Appearance;
  name: string;
  detail?: string;
  price?: string;
  on?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: on }}
      accessibilityLabel={[name, detail, price].filter(Boolean).join(', ')}
      onPress={onPress}
      style={({ pressed }) => [styles.row, (on || pressed) && styles.rowOn]}
    >
      <View style={styles.words}>
        <Text style={styles.name} numberOfLines={1}>
          {name}
        </Text>
        {detail ? (
          <Text style={styles.detail} numberOfLines={1}>
            {detail}
          </Text>
        ) : null}
      </View>
      {price === undefined ? null : (
        <Text style={styles.price} numberOfLines={2}>
          {price}
        </Text>
      )}
      <View style={styles.tick}>{on ? <Glyph name="check" size={18} color={appearance.foreground} /> : null}</View>
    </Pressable>
  );
}

const createStyles = (appearance: Appearance) =>
  StyleSheet.create({
    search: {
      height: 46,
      marginTop: 12,
      paddingHorizontal: 12,
      borderRadius: 12,
      backgroundColor: appearance.neutralFill,
      color: appearance.foreground,
      fontSize: 16,
    },
    heading: {
      color: appearance.muted,
      fontSize: 13,
      fontWeight: '600',
      marginTop: 18,
      marginBottom: 6,
      marginHorizontal: 10,
    },
    nothing: { color: appearance.muted, fontSize: 14, lineHeight: 20, marginTop: 16, marginHorizontal: 10 },
    row: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 10, borderRadius: 12 },
    rowOn: { backgroundColor: appearance.neutralFill },
    words: { flex: 1, minWidth: 0 },
    name: { color: appearance.foreground, fontSize: 15 },
    detail: { color: appearance.muted, fontSize: 13 },
    second: { flexShrink: 1 },
    price: { maxWidth: '40%', color: appearance.foreground, fontSize: 14, textAlign: 'right' },
    tick: { width: 20 },
    line: { height: StyleSheet.hairlineWidth, backgroundColor: appearance.neutralFill, marginVertical: 8 },
    everyTime: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 10 },
  });
