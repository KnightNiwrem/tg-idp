import type { Client } from '@libsql/client';
import { type Context, Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { decodePublicKey, deriveKid } from './public-key.ts';
import { createRegistration, findRegistration } from './registrations.ts';

const notImplemented = (c: Context) => c.json({ error: 'not_implemented' }, 501);

/** Upper bound for JSON request bodies; a registration body is under 100 bytes. */
const MAX_REQUEST_BODY_BYTES = 1024;

export interface AppOptions {
  database: Client;
  /** Window to confirm a registration via `/confirm <code>`. Defaults to 5 minutes. */
  pendingRegistrationTtlSeconds?: number;
  /** How long registrations are kept after their confirmation window ends. Defaults to 24 hours. */
  finishedRegistrationRetentionSeconds?: number;
  /** Current time as Unix epoch seconds. Defaults to the system clock. */
  currentEpochSeconds?: () => number;
}

/** Reads the request body as JSON, returning `undefined` when it is not valid JSON. */
async function readJsonBody(c: Context): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    return undefined;
  }
}

const registrationRequestSchema = z.object({
  botId: z.int().positive(),
  publicKey: z.string().transform((encoded, context) => {
    const bytes = decodePublicKey(encoded);
    if (bytes === undefined) {
      context.issues.push({
        code: 'custom',
        message: 'Invalid Ed25519 public key',
        input: encoded,
      });
      return z.NEVER;
    }
    return { encoded, bytes };
  }),
});

/** Maps the first validation issue in `error` to the API error code for the offending field. */
function registrationRequestError(
  error: z.ZodError,
): 'invalid_bot_id' | 'invalid_public_key' | 'malformed_body' {
  const field = error.issues[0]?.path[0];
  if (field === 'botId') return 'invalid_bot_id';
  if (field === 'publicKey') return 'invalid_public_key';
  return 'malformed_body';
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

  app.onError((error, c) => {
    console.error(error);
    return c.json({ error: 'internal_error' }, 500);
  });

  // Covers unknown paths and unsupported methods on known paths alike.
  app.notFound((c) => c.json({ error: 'not_found' }, 404));

  const limitRequestBody = bodyLimit({
    maxSize: MAX_REQUEST_BODY_BYTES,
    onError: (c) => c.json({ error: 'body_too_large' }, 413),
  });

  app.post('/v1/registrations', limitRequestBody, async (c) => {
    const parsed = registrationRequestSchema.safeParse(await readJsonBody(c));
    if (!parsed.success) {
      return c.json({ error: registrationRequestError(parsed.error) }, 400);
    }
    const { botId, publicKey } = parsed.data;

    const registration = await createRegistration(
      database,
      { botId, publicKey: publicKey.encoded, kid: await deriveKid(publicKey.bytes) },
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
    } catch (error) {
      console.error(error);
      return c.json({ status: 'unavailable' }, 503);
    }
  });

  return app;
}
