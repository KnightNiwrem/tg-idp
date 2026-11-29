import type { Client } from '@libsql/client';
import { type Context, Hono } from 'hono';
import { decodePublicKey, deriveKid } from './public-key.ts';
import { createRegistration, findRegistration } from './registrations.ts';

const notImplemented = (c: Context) => c.json({ error: 'not_implemented' }, 501);

export interface AppOptions {
  database: Client;
  /** Window to confirm a registration via `/confirm <code>`. Defaults to 5 minutes. */
  pendingRegistrationTtlSeconds?: number;
  /** How long registrations are kept after their confirmation window ends. Defaults to 24 hours. */
  finishedRegistrationRetentionSeconds?: number;
  /** Current time as Unix epoch seconds. Defaults to the system clock. */
  currentEpochSeconds?: () => number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Reads a JSON object body, returning `undefined` when the body is not a JSON object. */
async function readJsonObject(c: Context): Promise<Record<string, unknown> | undefined> {
  try {
    const body: unknown = await c.req.json();
    return isRecord(body) ? body : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Creates the IdP HTTP API as a Hono app, whose `fetch` method is a web-standard fetch handler.
 */
export function createApp(options: AppOptions): Hono {
  const {
    database,
    pendingRegistrationTtlSeconds = 5 * 60,
    finishedRegistrationRetentionSeconds = 24 * 60 * 60,
    currentEpochSeconds = () => Math.floor(Date.now() / 1000),
  } = options;
  const app = new Hono();

  app.use(async (c, next) => {
    c.header('Cache-Control', 'no-store');
    await next();
  });

  app.post('/v1/registrations', async (c) => {
    const body = await readJsonObject(c);
    if (body === undefined) return c.json({ error: 'malformed_body' }, 400);
    const { botId, publicKey } = body;
    if (typeof botId !== 'number' || !Number.isSafeInteger(botId) || botId <= 0) {
      return c.json({ error: 'invalid_bot_id' }, 400);
    }
    const publicKeyBytes = typeof publicKey === 'string' ? decodePublicKey(publicKey) : undefined;
    if (typeof publicKey !== 'string' || publicKeyBytes === undefined) {
      return c.json({ error: 'invalid_public_key' }, 400);
    }

    const registration = await createRegistration(
      database,
      { botId, publicKey, kid: await deriveKid(publicKeyBytes) },
      {
        nowEpochSeconds: currentEpochSeconds(),
        pendingTtlSeconds: pendingRegistrationTtlSeconds,
        finishedRetentionSeconds: finishedRegistrationRetentionSeconds,
      },
    );
    const { code, kid, status, expiresAt } = registration;
    return c.json({ code, kid, status, expiresAt }, 201);
  });

  app.get('/v1/registrations/:code', async (c) => {
    const registration = await findRegistration(
      database,
      c.req.param('code'),
      currentEpochSeconds(),
    );
    if (registration === undefined) return c.json({ error: 'registration_not_found' }, 404);
    const { status, botId, kid, expiresAt, managementKeyExpiresAt } = registration;
    return c.json({ status, botId, kid, expiresAt, managementKeyExpiresAt });
  });

  app.post('/v1/bots/:botId/keys', notImplemented);
  app.delete('/v1/bots/:botId/keys', notImplemented);
  app.delete('/v1/bots/:botId/keys/:kid', notImplemented);
  app.delete('/v1/bots/:botId/management-key', notImplemented);
  app.get('/v1/bots/:botId/jwks', notImplemented);
  app.get('/v1/auth/verify', notImplemented);

  app.get('/health', async (c) => {
    try {
      await database.execute('SELECT 1');
      return c.json({ status: 'ok' });
    } catch {
      return c.json({ status: 'unavailable' }, 503);
    }
  });

  return app;
}
