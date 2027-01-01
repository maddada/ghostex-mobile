// @ts-expect-error Bun runs the tests; the app has no types for it.
import { describe, expect, test } from 'bun:test';

import { fitsLast, fitsMain, MAIN_GAP, SEAT_LEAST, seatRoom } from './seatRoom';

const LANGUAGES: Record<string, string[][]> = {
  en: [['Snooze', 'Skip', 'Back'], ['Reply', 'Replied', 'Add to Chat'], ['Discard', 'Open'], ['Seen', 'Done']],
  de: [['Zurückstellen', 'Überspringen'], ['Antworten', 'In den Chat'], ['Verwerfen'], ['Gesehen', 'Erledigt']],
  ru: [['Отложить', 'Пропустить'], ['Ответить', 'Добавить в чат'], ['Отбросить'], ['Просмотрено', 'Готово']],
  zh: [['延后', '跳过'], ['回复', '添加到聊天'], ['放弃'], ['已查看', '完成']],
};
/** A phone's width without the bar's own edges. */
const roomOf = (phone: number) => phone - 30;

describe('the seats of Catch up', () => {
  test('stay in one row that fits, on every phone, in every language and text size', () => {
    for (const [language, words] of Object.entries(LANGUAGES))
      for (const phone of [360, 393, 430])
        for (const scale of [1, 1.3, 2, 3.1]) {
          const places = seatRoom(roomOf(phone), words, scale);
          if (places === null) {
            // The longest words on a small phone keep the rows they had before.
            expect(phone).toBeLessThan(402);
            expect(['de', 'ru']).toContain(language);
            continue;
          }
          const all = places.widths.reduce((sum, width) => sum + width, 0) + MAIN_GAP;
          expect(all + (places.main > 0 ? places.main + MAIN_GAP : 0)).toBeLessThanOrEqual(roomOf(phone) + 0.01);
          for (const width of places.widths) expect(width).toBeGreaterThanOrEqual(SEAT_LEAST);
        }
  });

  test('a word is never broken by a font a little wider than counted', () => {
    // "Snooze" and "Discard" as the iPhone draws them, with the seat's own sides.
    const { widths } = seatRoom(roomOf(402), LANGUAGES.en!, 1)!;
    expect(widths[0]).toBeGreaterThan(49 + 6);
    expect(widths[2]).toBeGreaterThan(51 + 6);
    const small = seatRoom(roomOf(360), LANGUAGES.en!, 1)!;
    expect(fitsLast('Seen', small, 1)).toBe(true);
    expect(fitsLast('Wiederherstellen', small, 1)).toBe(false);
  });

  test('Approve stands beside the last seat on the smallest phone, and a long answer over the row', () => {
    const places = seatRoom(roomOf(360), LANGUAGES.en!, 1)!;
    expect(places.main).toBeGreaterThan(0);
    expect(fitsMain('Approve', places, 1)).toBe(true);
    expect(fitsMain('Open the pull request and merge it', places, 1)).toBe(false);
  });
});
