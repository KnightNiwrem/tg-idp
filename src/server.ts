import { createClient } from '@libsql/client';
import { createApp } from './app.ts';
import { migrateDatabase } from './database.ts';

/**
 * IdP server entry point for Bun and `deno serve`, which serve the default export's `fetch`.
 * Configured by `TG_IDP_DATABASE_URL` (default `file:tg-idp.db`) and, for remote libSQL databases,
 * `TG_IDP_DATABASE_AUTH_TOKEN`.
 */
const database = createClient({
  // Empty values count as unset.
  url: process.env.TG_IDP_DATABASE_URL || 'file:tg-idp.db',
  authToken: process.env.TG_IDP_DATABASE_AUTH_TOKEN || undefined,
});
await migrateDatabase(database);

export default createApp({ database });
