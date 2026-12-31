/** When an account that hit its limit works again, in the app's language. */
import { fill } from './fill';
import { currentLanguage, t } from './index';

/** "resets in 5m", "resets in 2h 14m" or "resets Fri 9:29 PM" for an ISO time; null when there is none. */
export function cooldownReset(iso: string, nowMs: number = Date.now()): string | null {
  const targetMs = Date.parse(iso);
  if (!Number.isFinite(targetMs)) return null;
  const seconds = Math.floor((targetMs - nowMs) / 1000);
  if (seconds <= 0) return t('ready soon');
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return fill('resets in {time}', { time: fill('{count}m', { count: Math.max(1, minutes) }) });
  if (minutes < 24 * 60) {
    const time = fill('{hours}h {minutes}m', { hours: Math.floor(minutes / 60), minutes: minutes % 60 });
    return fill('resets in {time}', { time });
  }
  const date = new Date(targetMs);
  const weekday = date.toLocaleDateString(currentLanguage(), { weekday: 'short' });
  const time = date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  return fill('resets {day}', { day: `${weekday} ${time}` });
}
