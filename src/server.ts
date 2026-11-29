import { createApp } from './app.ts';
import { openDatabase } from './database.ts';

/**
 * IdP server entry point for Bun and `deno serve`, which serve the default export's `fetch`.
 * Configured by `TG_IDP_DATABASE_URL` (default `file:tg-idp.db`) and, for remote libSQL databases,
 * `TG_IDP_DATABASE_AUTH_TOKEN`. Empty values count as unset.
 */
const database = await openDatabase({
  url: process.env.TG_IDP_DATABASE_URL || 'file:tg-idp.db',
  authToken: process.env.TG_IDP_DATABASE_AUTH_TOKEN || undefined,
});

export default createApp({ database });
