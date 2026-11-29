import { base64url } from 'jose';

/**
 * Canonical unpadded base64url encoding of 32 bytes: 43 characters, where the last character
 * carries 4 data bits and 2 zero padding bits.
 */
const ENCODED_PUBLIC_KEY_PATTERN = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;

const FIELD_PRIME = 2n ** 255n - 19n;

function modulo(value: bigint): bigint {
  const remainder = value % FIELD_PRIME;
  return remainder < 0n ? remainder + FIELD_PRIME : remainder;
}

function modularPower(base: bigint, exponent: bigint): bigint {
  let result = 1n;
  let factor = modulo(base);
  for (let remaining = exponent; remaining > 0n; remaining >>= 1n) {
    if (remaining & 1n) result = (result * factor) % FIELD_PRIME;
    factor = (factor * factor) % FIELD_PRIME;
  }
  return result;
}

function modularInverse(value: bigint): bigint {
  return modularPower(value, FIELD_PRIME - 2n);
}

/** Edwards curve constant `d = -121665 / 121666` of edwards25519. */
const CURVE_D = modulo(-121665n * modularInverse(121666n));

/**
 * y-coordinate of an order-8 point; its negation is the y-coordinate of the other two. Little-endian
 * hex `26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05`, as in libsodium's blocklist.
 */
const ORDER_EIGHT_Y = 2707385501144840649318225287225658788936804267575313519463743609750303402022n;

/**
 * The y-coordinates of all eight small-order points: the identity (1), order 2 (-1), order 4 (0),
 * and order 8 (±ORDER_EIGHT_Y).
 */
const SMALL_ORDER_Y = new Set([
  0n,
  1n,
  FIELD_PRIME - 1n,
  ORDER_EIGHT_Y,
  FIELD_PRIME - ORDER_EIGHT_Y,
]);

/**
 * Whether `publicKey` (RFC 8032 encoding) is a canonical edwards25519 point outside the
 * small-order subgroup. WebCrypto does not check this when importing raw Ed25519 keys.
 */
function isValidPointEncoding(publicKey: Uint8Array): boolean {
  // Little-endian y-coordinate; the top bit is the sign of x, which any valid y admits.
  let y = 0n;
  for (let index = 31; index >= 0; index--) {
    const byte = index === 31 ? publicKey[index] & 0x7f : publicKey[index];
    y = (y << 8n) | BigInt(byte);
  }
  if (y >= FIELD_PRIME || SMALL_ORDER_Y.has(y)) return false;

  // The curve equation -x² + y² = 1 + d·x²·y² gives x² = (y² - 1) / (d·y² + 1), which is nonzero
  // because y = ±1 (the only points with x = 0) are small-order. The point exists, for either sign
  // of x, exactly when x² is a quadratic residue (Euler's criterion). The denominator is never
  // zero because -1/d is not a square in the field.
  const ySquared = (y * y) % FIELD_PRIME;
  const xSquared = modulo((ySquared - 1n) * modularInverse(CURVE_D * ySquared + 1n));
  return modularPower(xSquared, (FIELD_PRIME - 1n) / 2n) === 1n;
}

/**
 * Decodes an unpadded base64url raw Ed25519 public key, returning `undefined` unless it is a
 * canonical 32-byte encoding of a valid point outside the small-order subgroup.
 */
export function decodePublicKey(encodedPublicKey: string): Uint8Array<ArrayBuffer> | undefined {
  if (!ENCODED_PUBLIC_KEY_PATTERN.test(encodedPublicKey)) return undefined;
  const publicKey = Uint8Array.from(base64url.decode(encodedPublicKey));
  return isValidPointEncoding(publicKey) ? publicKey : undefined;
}

/** Key ID: the first 16 characters of `base64url(SHA-256(publicKey))`. */
export async function deriveKid(publicKey: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', publicKey);
  return base64url.encode(new Uint8Array(digest)).slice(0, 16);
}
