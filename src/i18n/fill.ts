import { t } from './index';

/** A sentence with its values filled in after it was translated, so each language places them itself. */
export const fill = (sentence: string, values: Readonly<Record<string, string | number>>): string =>
  t(sentence).replace(/\{(\w+)\}/g, (whole, key: string) => String(values[key] ?? whole));
