import type { Client, Row } from '@libsql/client';
import { base64url } from 'jose';

/**
 * Stored registration states. `expired` is never stored: a `pending` registration reads as
 * `expired` once its confirmation window has passed.
 */
const STORED_STATUSES = ['pending', 'confirmed', 'cancelled'] as const;
type StoredRegistrationStatus = (typeof STORED_STATUSES)[number];
type RegistrationStatus = StoredRegistrationStatus | 'expired';

interface Registration {
  code: string;
  botId: number;
  kid: string;
  publicKey: string;
  status: RegistrationStatus;
  createdAt: number;
  expiresAt: number;
  managementKeyExpiresAt: number | undefined;
}

function isStoredStatus(value: string): value is StoredRegistrationStatus {
  return (STORED_STATUSES as readonly string[]).includes(value);
}

/** A single-use confirmation code with 128 bits of CSPRNG entropy, encoded as base64url. */
function generateCode(): string {
  return base64url.encode(crypto.getRandomValues(new Uint8Array(16)));
}

interface NewRegistration {
  botId: number;
  kid: string;
  publicKey: string;
}

interface RegistrationTiming {
  nowEpochSeconds: number;
  pendingTtlSeconds: number;
  finishedRetentionSeconds: number;
}

/**
 * Stores a pending registration and purges registrations whose confirmation window ended more
 * than the retention period ago.
 */
export async function createRegistration(
  database: Client,
  registration: NewRegistration,
  timing: RegistrationTiming,
): Promise<Registration> {
  const code = generateCode();
  const createdAt = timing.nowEpochSeconds;
  const expiresAt = createdAt + timing.pendingTtlSeconds;
  await database.batch(
    [
      {
        sql: 'DELETE FROM registrations WHERE expires_at <= ?',
        args: [createdAt - timing.finishedRetentionSeconds],
      },
      {
        sql: `INSERT INTO registrations (code, bot_id, kid, public_key, status, created_at, expires_at)
              VALUES (?, ?, ?, ?, 'pending', ?, ?)`,
        args: [
          code,
          registration.botId,
          registration.kid,
          registration.publicKey,
          createdAt,
          expiresAt,
        ],
      },
    ],
    'write',
  );
  return {
    ...registration,
    code,
    status: 'pending',
    createdAt,
    expiresAt,
    managementKeyExpiresAt: undefined,
  };
}

function readInteger(row: Row, column: string): number {
  const value = row[column];
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
    throw new TypeError(`registrations.${column} is not a safe integer`);
  }
  return value;
}

function readText(row: Row, column: string): string {
  const value = row[column];
  if (typeof value !== 'string') throw new TypeError(`registrations.${column} is not text`);
  return value;
}

function readStoredStatus(row: Row): StoredRegistrationStatus {
  const status = readText(row, 'status');
  if (!isStoredStatus(status)) {
    throw new TypeError(`registrations.status has unknown value ${status}`);
  }
  return status;
}

export async function findRegistration(
  database: Client,
  code: string,
  nowEpochSeconds: number,
): Promise<Registration | undefined> {
  const result = await database.execute({
    sql: `SELECT code, bot_id, kid, public_key, status, created_at, expires_at,
                 management_key_expires_at
          FROM registrations WHERE code = ?`,
    args: [code],
  });
  const row = result.rows[0];
  if (row === undefined) return undefined;
  const storedStatus = readStoredStatus(row);
  const expiresAt = readInteger(row, 'expires_at');
  return {
    code: readText(row, 'code'),
    botId: readInteger(row, 'bot_id'),
    kid: readText(row, 'kid'),
    publicKey: readText(row, 'public_key'),
    status: storedStatus === 'pending' && nowEpochSeconds >= expiresAt ? 'expired' : storedStatus,
    createdAt: readInteger(row, 'created_at'),
    expiresAt,
    managementKeyExpiresAt:
      row.management_key_expires_at === null
        ? undefined
        : readInteger(row, 'management_key_expires_at'),
  };
}
