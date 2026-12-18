import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { type ChildProcess, spawn } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Black-box suite: boots the app as a subprocess and talks plain HTTP, so the
// same assertions keep passing after the app is migrated to another framework.
const port = 3900 + Math.floor(Math.random() * 500);
const baseUrl = `http://127.0.0.1:${port}`;

let server: ChildProcess;

async function waitForHealth(): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt++) {
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('server did not become healthy in time');
}

async function login(email: string, password: string): Promise<Response> {
  return fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
}

before(async () => {
  const archetypeRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  server = spawn(process.execPath, ['--import', 'tsx', 'src/server.ts'], {
    cwd: archetypeRoot,
    env: { ...process.env, PORT: String(port) },
    stdio: 'ignore',
  });
  await waitForHealth();
});

after(() => {
  server.kill('SIGTERM');
});

describe('health and routing', () => {
  test('health endpoint reports ok', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.status, 'ok');
  });

  test('unknown routes return a JSON 404', async () => {
    const res = await fetch(`${baseUrl}/api/nope`);
    assert.equal(res.status, 404);
    const body = await res.json();
    assert.equal(body.error, 'Not found');
  });
});

describe('users read endpoints', () => {
  test('lists the seed users', async () => {
    const res = await fetch(`${baseUrl}/api/users`);
    assert.equal(res.status, 200);
    const users = await res.json();
    assert.ok(Array.isArray(users));
    assert.ok(users.length >= 2);
    assert.ok(users.some((u: { email: string }) => u.email === 'alice@example.com'));
  });

  test('returns 404 for a missing user', async () => {
    const res = await fetch(`${baseUrl}/api/users/9999`);
    assert.equal(res.status, 404);
  });
});

describe('auth', () => {
  test('rejects mutations without a token', async () => {
    const res = await fetch(`${baseUrl}/api/users`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Eve', email: 'eve@example.com' }),
    });
    assert.equal(res.status, 401);
  });

  test('rejects bad credentials', async () => {
    const res = await login('alice@example.com', 'wrong-pass');
    assert.equal(res.status, 401);
  });

  test('rejects a malformed login body', async () => {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'alice@example.com' }),
    });
    assert.equal(res.status, 400);
  });

  test('logout invalidates the token', async () => {
    const loginRes = await login('bob@example.com', 'bob-demo-pass');
    assert.equal(loginRes.status, 200);
    const { token } = await loginRes.json();

    const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(logoutRes.status, 204);

    const createRes = await fetch(`${baseUrl}/api/users`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ name: 'Eve', email: 'eve@example.com' }),
    });
    assert.equal(createRes.status, 401);
  });
});

describe('authenticated user CRUD', () => {
  let token: string;

  before(async () => {
    const res = await login('alice@example.com', 'alice-demo-pass');
    assert.equal(res.status, 200);
    token = (await res.json()).token;
  });

  function authHeaders(): Record<string, string> {
    return { 'content-type': 'application/json', authorization: `Bearer ${token}` };
  }

  test('create, read, update, and delete a user', async () => {
    const createRes = await fetch(`${baseUrl}/api/users`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ name: 'Carol Reyes', email: 'carol@example.com' }),
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    assert.equal(created.name, 'Carol Reyes');
    assert.ok(created.id);

    const getRes = await fetch(`${baseUrl}/api/users/${created.id}`);
    assert.equal(getRes.status, 200);

    const updateRes = await fetch(`${baseUrl}/api/users/${created.id}`, {
      method: 'PUT',
      headers: authHeaders(),
      body: JSON.stringify({ name: 'Carol R.', email: 'carol@example.com' }),
    });
    assert.equal(updateRes.status, 200);
    const updated = await updateRes.json();
    assert.equal(updated.name, 'Carol R.');

    const deleteRes = await fetch(`${baseUrl}/api/users/${created.id}`, {
      method: 'DELETE',
      headers: authHeaders(),
    });
    assert.equal(deleteRes.status, 204);

    const goneRes = await fetch(`${baseUrl}/api/users/${created.id}`);
    assert.equal(goneRes.status, 404);
  });

  test('rejects invalid payloads with 400', async () => {
    const res = await fetch(`${baseUrl}/api/users`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ name: '', email: 'not-an-email' }),
    });
    assert.equal(res.status, 400);
  });

  test('rejects duplicate emails with 409', async () => {
    const res = await fetch(`${baseUrl}/api/users`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ name: 'Alice Clone', email: 'alice@example.com' }),
    });
    assert.equal(res.status, 409);
  });

  test('updating a missing user returns 404', async () => {
    const res = await fetch(`${baseUrl}/api/users/9999`, {
      method: 'PUT',
      headers: authHeaders(),
      body: JSON.stringify({ name: 'Ghost', email: 'ghost@example.com' }),
    });
    assert.equal(res.status, 404);
  });
});
