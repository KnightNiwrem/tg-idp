import { type Client, createClient } from '@libsql/client';

/**
 * How long a local `file:` database operation waits for another connection's lock (in this or
 * another process, e.g. during a blue-green deployment) before failing with `SQLITE_BUSY`.
 * Remote databases ignore it.
 */
const LOCAL_DATABASE_BUSY_TIMEOUT_MILLISECONDS = 5000;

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

/**
 * Creates any missing tables and indexes in one transaction. Safe to run on every startup.
 * `Client.migrate` disables foreign-key enforcement for the transaction, as SQLite table rebuilds
 * require.
 */
async function migrateDatabase(database: Client): Promise<void> {
  await database.migrate(SCHEMA_STATEMENTS);
}

interface DatabaseLocation {
  /** libSQL URL: `file:` for a local file, `:memory:`, or a remote `libsql:`/`https:` URL. */
  url: string;
  /** Credential for remote databases. */
  authToken?: string | undefined;
}

/**
 * Opens the database at `location` and applies the schema. Local files use WAL and a busy
 * timeout so several processes can share them.
 */
export async function openDatabase(location: DatabaseLocation): Promise<Client> {
  const database = createClient({
    url: location.url,
    authToken: location.authToken,
    timeout: LOCAL_DATABASE_BUSY_TIMEOUT_MILLISECONDS,
  });
  try {
    if (location.url.startsWith('file:')) {
      // WAL lets readers proceed alongside a writer, including across processes sharing the file.
      // The mode is stored in the database file, and cannot be changed inside a transaction.
      await database.execute('PRAGMA journal_mode = WAL');
    }
    await migrateDatabase(database);
  } catch (error) {
    database.close();
    throw error;
  }
  return database;
}
