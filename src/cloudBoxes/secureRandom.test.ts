/** Run with `bun test src/cloudBoxes/secureRandom.test.ts`: the random bytes a phone starts a cloud box with. */

declare const require: (name: string) => any;
const { expect, test } = require('bun:test');
const { secureRandomBytes } = require('./secureRandom');

const hex = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');

test("takes a UUID's random digits, without its version and variant, and a second one when needed", () => {
  const uuids = ['00112233-4455-4677-9899-aabbccddeeff', 'ffeeddcc-bbaa-4988-8776-554433221100'];
  const bytes = secureRandomBytes(16, () => uuids.shift());
  expect(hex(bytes)).toBe('001122334455677899aabbccddeeff' + 'ff');
  expect(uuids).toEqual([]);
});

test('needs no crypto.getRandomValues, which a phone does not have', () => {
  const real = globalThis.crypto.getRandomValues;
  globalThis.crypto.getRandomValues = () => {
    throw new Error('not on a phone');
  };
  try {
    expect(secureRandomBytes(16).length).toBe(16);
    expect(hex(secureRandomBytes(16))).not.toBe(hex(secureRandomBytes(16)));
  } finally {
    globalThis.crypto.getRandomValues = real;
  }
});
