// @ts-expect-error -- the repo has no types for `bun:test`
import { describe, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(__dirname, '../..');
const RES = 'modules/ghostex-native/android/src/main';
const ICON = 'ic_ghostex_notification';
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8');

/** The app's own Android code: what we write in Kotlin or Java, and the plugins that write into the generated project. */
const nativeCode = execFileSync('git', ['ls-files', 'modules', 'plugins', 'patches'], { cwd: ROOT, encoding: 'utf8' })
  .split('\n')
  .filter((path) => /\.(kt|java|js|patch)$/.test(path));

describe('the status bar icon', () => {
  test('every notification we build uses the one drawing', () => {
    const used = nativeCode.flatMap((path) =>
      [...read(path).matchAll(/setSmallIcon\(([^)]*)\)/g)].map((match) => `${path}: ${match[1]}`),
    );
    expect(used.length).toBeGreaterThan(0);
    expect(used.filter((use) => !use.endsWith(`: R.drawable.${ICON}`))).toEqual([]);
  });

  test('so do the ones expo-notifications and Firebase show', () => {
    const manifest = read(`${RES}/AndroidManifest.xml`);
    for (const owner of ['expo.modules.notifications', 'com.google.firebase.messaging']) {
      expect(manifest).toMatch(
        new RegExp(`android:name="${owner}\\.default_notification_icon"\\s+android:resource="@drawable/${ICON}"`),
      );
    }
    // An `icon` given to the expo-notifications plugin would write the same two entries with another drawing.
    const plugin = JSON.parse(read('app.json')).expo.plugins.find(
      (entry: unknown) => Array.isArray(entry) && entry[0] === 'expo-notifications',
    );
    expect(plugin[1].icon).toBeUndefined();
  });

  test('the drawing is 24 dp, white, and fills it up to the 1 dp edge', () => {
    const xml = read(`${RES}/res/drawable/${ICON}.xml`);
    expect(xml).toContain('android:width="24dp"');
    expect(xml).toContain('android:height="24dp"');
    expect([...xml.matchAll(/android:fillColor="([^"]+)"/g)].map((match) => match[1])).toEqual(['#FFFFFFFF']);

    const scale = Number(/android:scaleX="([\d.]+)"/.exec(xml)?.[1]);
    const numbers = [.../android:pathData="([^"]+)"/.exec(xml)![1]!.matchAll(/[\d.]+/g)].map((match) => Number(match[0]));
    const edges = [Math.min(...numbers), Math.max(...numbers)].map((edge) => 12 + (edge - 12) * scale);
    expect(edges[0]).toBeCloseTo(1, 1);
    expect(edges[1]).toBeCloseTo(23, 1);
  });
});
