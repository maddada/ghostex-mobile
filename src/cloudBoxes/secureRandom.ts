import { uuid } from 'expo';

/**
 * Random bytes from the system's secure source. React Native has no `crypto.getRandomValues`, but Expo's native UUID
 * comes from `UUID()` on iOS and `UUID.randomUUID()` on Android, both secure; it throws where that is missing.
 */
export function secureRandomBytes(count: number, newUuid: () => string = uuid.v4): Uint8Array {
  const bytes = new Uint8Array(count);
  for (let filled = 0; filled < count; ) {
    // Digits 12 and 16 hold the UUID's version and variant; the other 30 are random.
    const digits = newUuid().replaceAll('-', '');
    const random = digits.slice(0, 12) + digits.slice(13, 16) + digits.slice(17);
    for (let at = 0; at < random.length && filled < count; at += 2) {
      bytes[filled++] = parseInt(random.slice(at, at + 2), 16);
    }
  }
  return bytes;
}
