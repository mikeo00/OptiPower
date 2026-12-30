import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { ApiError, apiRequest } from '../src/lib/api.js';

const realFetch = globalThis.fetch;
globalThis.document = { cookie: 'theme=x; op_csrf=token%20one' };
afterEach(() => { globalThis.fetch = realFetch; });

const reply = (status, body) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
const ok = (data) => reply(200, { success: true, data });
const expired = () => reply(401, { success: false, error: { status: 401, code: 'UNAUTHENTICATED', message: 'Your session has expired' } });

function answer(handler) {
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ path: url.replace('/api/v1', ''), method: options.method, headers: options.headers, body: options.body });
    return handler(calls.at(-1), calls);
  };
  return calls;
}

test('requests send the CSRF token only when they change something', async () => {
  const calls = answer(() => ok({ saved: true }));
  assert.deepEqual(await apiRequest('/facilities', { method: 'POST', body: { name: 'Site' } }), { saved: true });
  await apiRequest('/facilities');
  assert.equal(calls[0].headers.get('X-CSRF-Token'), 'token one');
  assert.equal(calls[0].body, '{"name":"Site"}');
  assert.equal(calls[1].headers.get('X-CSRF-Token'), null);
});

test('an expired session is renewed once for several requests, and each request is repeated', async () => {
  let renewed = false;
  const calls = answer(({ path }) => {
    if (path === '/auth/refresh') { renewed = true; return ok({}); }
    return renewed ? ok(path) : expired();
  });
  assert.deepEqual(await Promise.all([apiRequest('/assets'), apiRequest('/facilities')]), ['/assets', '/facilities']);
  assert.equal(calls.filter((call) => call.path === '/auth/refresh').length, 1);
});

test('a wrong password does not try to renew the session', async () => {
  const calls = answer(() => reply(401, { success: false, error: { status: 401, code: 'INVALID_CREDENTIALS', message: 'Email or password is incorrect' } }));
  await assert.rejects(apiRequest('/auth/login', { method: 'POST', body: {} }), (error) => error instanceof ApiError && error.status === 401 && error.code === 'INVALID_CREDENTIALS');
  assert.equal(calls.length, 1);
});

test('server errors, broken answers and no connection each give a readable message', async () => {
  answer(() => reply(409, { success: false, error: { status: 409, code: 'CONFLICT', message: 'This record already exists' } }));
  await assert.rejects(apiRequest('/x'), { message: 'This record already exists', status: 409 });
  answer(() => reply(502, '<html>'));
  await assert.rejects(apiRequest('/x'), { message: 'The server returned an unreadable response', status: 502 });
  answer(() => { throw new TypeError('fetch failed'); });
  await assert.rejects(apiRequest('/x'), /Cannot reach the OptiPower service/);
});
