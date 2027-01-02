import { afterAll, expect, mock, test } from 'bun:test';
import german from '../../i18n/locales/de.json';
import { stringKey } from '../../i18n/stringId';

const react = await import('react');
const original = { ...react };
const languageFile = { ...(await import('../../i18n/languageFile')) };
const words = { ...german, Wake: 'Aufwecken' };
mock.module('../../i18n/languageFile', () => ({
  ...languageFile,
  readLanguageFile: () => Object.fromEntries(Object.entries(words).map(([key, value]) => [stringKey(key), value])),
  clearLanguageFileStatus: () => {},
}));
const hooks = {
  ...react,
  useRef: (current) => ({ current }),
  useMemo: (make) => make(),
  useCallback: (fn) => fn,
  useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
  useDebugValue: () => {},
  useSyncExternalStore: (_, read) => read(),
  useContext: (context) => context._currentValue,
};
mock.module('react', () => ({ ...hooks, default: hooks }));
const { currentLanguage, setLanguage, t } = await import('../../i18n');
const { PickerRow, SegmentedRow, ToggleRow, ValueRow } = await import('./SettingsControls');
const ActionSheet = (await import('../../components/common/ActionSheet')).default;
const { AppSwitch } = await import('../../components/common/AppSwitch');
const previous = currentLanguage();
afterAll(() => {
  setLanguage(previous);
  mock.module('react', () => original);
  mock.module('../../i18n/languageFile', () => languageFile);
});

// Follow the real rows to the native labels and the choices handed to the sheet.
function inspect(node) {
  const text = [];
  const spoken = [];
  const choices = [];
  function visit(child) {
    if (Array.isArray(child)) return child.forEach(visit);
    if (typeof child === 'string') return text.push(child);
    if (!react.isValidElement(child) || child.type === AppSwitch) return;
    if (child.type === ActionSheet) return choices.push(...child.props.items.map((item) => item.label));
    if (typeof child.type === 'function') return visit(child.type(child.props));
    if (child.props.accessibilityLabel) spoken.push(child.props.accessibilityLabel);
    visit(child.props.children);
  }
  visit(node);
  return { text, spoken, choices };
}

test('German Settings keep computer names beside translated words', () => {
  setLanguage('de');
  expect(t('Home')).toBe('Startseite');
  expect(t('Wake')).toBe('Aufwecken');
  const options = [
    { value: 'none', label: 'None' },
    { value: 'a', label: 'Home', verbatim: true },
    { value: 'b', label: 'Wake', verbatim: true },
  ];
  for (const { value, label } of options.slice(1)) {
    const toggle = inspect(ToggleRow({ label, verbatim: true, value: true, onValueChange: () => {} }));
    expect(toggle.text).toContain(label);
    expect(toggle.spoken).toContain(label);
    expect(inspect(ValueRow({ label, verbatim: true, value: '1' })).text).toContain(label);
    const props = { label: 'Home', options, value, onChange: () => {} };
    const picker = inspect(PickerRow(props));
    expect(picker.text).toEqual(['Startseite', label]);
    expect(picker.spoken).toContain(`Startseite: ${label}`);
    expect(picker.choices).toEqual(['Keine', 'Home', 'Wake']);
    const segments = inspect(SegmentedRow(props));
    expect(segments.text).toEqual(picker.choices);
    expect(segments.spoken).toContain(label);
  }
});
