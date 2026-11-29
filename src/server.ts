import { createClient } from '@libsql/client';
import { createApp } from './app.ts';
import { migrateDatabase } from './database.ts';

/**
 * How long a local `file:` database operation waits for another connection's lock (in this or
 * another process, e.g. during a blue-green deployment) before failing with `SQLITE_BUSY`.
 * Remote databases ignore it.
 */
const LOCAL_DATABASE_BUSY_TIMEOUT_MILLISECONDS = 5000;

/**
 * IdP server entry point for Bun and `deno serve`, which serve the default export's `fetch`.
 * Configured by `TG_IDP_DATABASE_URL` (default `file:tg-idp.db`) and, for remote libSQL databases,
 * `TG_IDP_DATABASE_AUTH_TOKEN`.
 */
// Empty values count as unset.
const databaseUrl = process.env.TG_IDP_DATABASE_URL || 'file:tg-idp.db';
const database = createClient({
  url: databaseUrl,
  authToken: process.env.TG_IDP_DATABASE_AUTH_TOKEN || undefined,
  timeout: LOCAL_DATABASE_BUSY_TIMEOUT_MILLISECONDS,
});
if (databaseUrl.startsWith('file:')) {
  // WAL lets readers proceed alongside a writer, including across processes sharing the file.
  // The mode is stored in the database file, and cannot be changed inside a transaction.
  await database.execute('PRAGMA journal_mode = WAL');
}
await migrateDatabase(database);

export default createApp({ database });
