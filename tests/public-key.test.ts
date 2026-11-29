import { base64url } from 'jose';
import { describe, expect, test } from 'vitest';
import { decodePublicKey, deriveKid } from '../src/public-key.ts';

const toBase64url = (hex: string) =>
  base64url.encode(Uint8Array.from(hex.match(/../g) ?? [], (byte) => Number.parseInt(byte, 16)));

/** RFC 8032 section 7.1, test 1. */
const RFC_8032_PUBLIC_KEY = '11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo';

describe('decodePublicKey', () => {
  test('accepts a valid key and derives its kid', async () => {
    const publicKey = decodePublicKey(RFC_8032_PUBLIC_KEY);
    expect(publicKey).toHaveLength(32);
    expect(publicKey && (await deriveKid(publicKey))).toBe('If4x36FUomFia_hU');
  });

  test.each([
    ['nonzero padding bits', '11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURp'],
    ['y not on the curve', toBase64url(`02${'00'.repeat(31)}`)],
    ['non-canonical y (p + 3)', toBase64url(`f0${'ff'.repeat(30)}7f`)],
  ])('rejects %s', (_, encoded) => {
    expect(decodePublicKey(encoded)).toBeUndefined();
  });

  // Encodings of the small-order points (libsodium's blocklist), with and without the sign bit.
  test.each([
    `00${'00'.repeat(31)}`,
    `01${'00'.repeat(31)}`,
    `ec${'ff'.repeat(30)}7f`,
    '26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05',
    'c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a',
  ])('rejects small-order point %s', (hex) => {
    const signed = `${hex.slice(0, 62)}${(Number.parseInt(hex.slice(62), 16) | 0x80).toString(16)}`;
    expect(decodePublicKey(toBase64url(hex))).toBeUndefined();
    expect(decodePublicKey(toBase64url(signed))).toBeUndefined();
  });
});
