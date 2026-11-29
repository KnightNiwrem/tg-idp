import { createClient } from '@libsql/client';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createApp } from '../src/app.ts';
import { openDatabase } from '../src/database.ts';

const PUBLIC_KEY = '11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo';
const KID = 'If4x36FUomFia_hU';
/** Well-formed encoding of y = 2, which is not on the curve. */
const OFF_CURVE_PUBLIC_KEY = 'AgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const START = 1_732_752_000;

let now: number;
let database: Awaited<ReturnType<typeof openDatabase>>;
let app: ReturnType<typeof createApp>;

beforeEach(async () => {
  database = await openDatabase({ url: ':memory:' });
  now = START;
  app = createApp({ database, currentEpochSeconds: () => now });
});

afterEach(() => database.close());

interface CreatedRegistration {
  code: string;
  kid: string;
  status: string;
  expiresAt: number;
}

async function createRegistrationCode(botId: number): Promise<string> {
  const response = await postRegistration({ botId, publicKey: PUBLIC_KEY });
  return ((await response.json()) as CreatedRegistration).code;
}

function postRegistration(body: unknown) {
  return app.request('/v1/registrations', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('registrations', () => {
  test('creates a pending registration that can be looked up by code', async () => {
    const created = await postRegistration({ botId: 123, publicKey: PUBLIC_KEY });
    expect(created.status).toBe(201);
    expect(created.headers.get('Cache-Control')).toBe('no-store');
    const { code, ...rest } = (await created.json()) as CreatedRegistration;
    expect(code).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(rest).toEqual({ kid: KID, status: 'pending', expiresAt: START + 300 });

    const found = await app.request(`/v1/registrations/${code}`);
    expect(found.status).toBe(200);
    expect(await found.json()).toEqual({
      status: 'pending',
      botId: 123,
      kid: KID,
      expiresAt: START + 300,
    });
  });

  test('reports a pending registration as expired once its window passes', async () => {
    const code = await createRegistrationCode(123);
    now = START + 300;
    const found = await app.request(`/v1/registrations/${code}`);
    expect(await found.json()).toMatchObject({ status: 'expired' });
  });

  test('purges registrations past retention on later writes', async () => {
    const code = await createRegistrationCode(123);
    now = START + 300 + 24 * 60 * 60;
    await createRegistrationCode(456);
    const response = await app.request(`/v1/registrations/${code}`);
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: 'registration_not_found' });
  });

  test.each([
    ['a body that is not JSON', '{', 'malformed_body'],
    ['a non-positive botId', JSON.stringify({ botId: 0, publicKey: PUBLIC_KEY }), 'invalid_bot_id'],
    [
      'an invalid publicKey',
      JSON.stringify({ botId: 123, publicKey: OFF_CURVE_PUBLIC_KEY }),
      'invalid_public_key',
    ],
  ])('rejects %s', async (_, body, error) => {
    const response = await app.request('/v1/registrations', { method: 'POST', body });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error });
  });
});

test('unknown routes return a JSON error', async () => {
  const response = await app.request('/v1/registrations', { method: 'DELETE' });
  expect(response.status).toBe(404);
  expect(await response.json()).toEqual({ error: 'not_found' });
});

describe('with the database unavailable', () => {
  // Database failures are logged; silence them here and check that they are.
  beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => {}));
  afterEach(() => {
    expect(console.error).toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  const unavailableApp = () => {
    const database = createClient({ url: ':memory:' });
    database.close();
    return createApp({ database });
  };

  test('health reports 503', async () => {
    const response = await unavailableApp().request('/health');
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ status: 'unavailable' });
  });

  test('requests fail with a JSON error that is not cached', async () => {
    const response = await unavailableApp().request('/v1/registrations/any-code');
    expect(response.status).toBe(500);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(await response.json()).toEqual({ error: 'internal_error' });
  });
});
