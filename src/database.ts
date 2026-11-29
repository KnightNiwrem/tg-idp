import type { Client } from '@libsql/client';

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS registrations (
    code TEXT PRIMARY KEY NOT NULL,
    bot_id INTEGER NOT NULL,
    kid TEXT NOT NULL,
    public_key TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending', 'confirmed', 'cancelled')),
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    management_key_expires_at INTEGER
  )`,
  // Supports the retention purge that runs on every registration write.
  'CREATE INDEX IF NOT EXISTS registrations_expires_at ON registrations (expires_at)',
];

/** Creates any missing tables. Safe to run on every startup. */
export async function migrateDatabase(database: Client): Promise<void> {
  await database.batch(SCHEMA_STATEMENTS, 'write');
}
