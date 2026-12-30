import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import request from 'supertest';

process.env.LOG_LEVEL = 'silent';
process.env.TRUST_PROXY = '1';
const [{ app }, { env }, { prisma }, { sendAlertEmail }] = await Promise.all([
  import('../src/app.js'), import('../src/config/env.js'), import('../src/lib/prisma.js'), import('../src/services/emailService.js'),
]);

// Nothing leaves this computer: Resend is replaced by a list of what would have been sent.
const realFetch = globalThis.fetch;
let sent = [];
let resendStatus = 200;
const user = `${randomUUID()}@optipower-test.dev`;
before(async () => {
  Object.assign(env, { RESEND_API_KEY: 'test-key', EMAIL_FROM: 'sender@optipower-test.dev', CONTACT_EMAIL: 'inbox@optipower-test.dev' });
  globalThis.fetch = async (url, options) => {
    const headers = new globalThis.Headers(options.headers);
    sent.push({ url: String(url), key: headers.get('authorization'), once: headers.get('idempotency-key'), ...JSON.parse(options.body) });
    const status = Array.isArray(resendStatus) ? resendStatus.shift() : resendStatus;
    return globalThis.Response.json(status === 200 ? { id: 'email-1' } : { name: 'error', message: 'Refused', statusCode: status }, { status });
  };
  await prisma.user.create({ data: { email: user, fullName: 'Email test', passwordHash: 'unused' } });
});
after(async () => {
  globalThis.fetch = realFetch;
  await prisma.user.deleteMany({ where: { email: user } });
  await prisma.$disconnect();
});

const post = (path, ip, body) => request(app).post(`/api/v1${path}`).set('x-forwarded-for', ip).send(body);
const message = { name: 'Sam\r\nBcc: x', email: 'visitor@optipower-test.dev', facilityType: 'HOTEL', message: 'Hello' };

test('a contact message reaches the inbox, twice a day per address and per email', async () => {
  sent = [];
  assert.equal((await post('/contact', '10.0.0.1', { ...message, email: 'bad' })).status, 400);
  const first = await post('/contact', '10.0.0.1', message);
  assert.equal(first.status, 200);
  assert.ok(!JSON.stringify(first.body).includes('inbox@'));
  assert.equal(sent[0].url, 'https://api.resend.com/emails');
  assert.equal(sent[0].key, 'Bearer test-key');
  assert.equal(sent[0].to, 'inbox@optipower-test.dev');
  assert.equal(sent[0].reply_to, message.email);
  assert.equal(sent[0].subject, 'OptiPower contact form: Sam Bcc: x');
  assert.equal((await post('/contact', '10.0.0.1', message)).status, 200);

  const sameVisitor = await post('/contact', '10.0.0.1', { ...message, email: 'other@optipower-test.dev' });
  assert.equal(sameVisitor.status, 429);
  assert.equal(sameVisitor.body.error.code, 'DAILY_LIMIT_REACHED');
  assert.equal((await post('/contact', '10.0.0.2', { ...message, email: message.email.toUpperCase() })).status, 429);
  assert.equal(sent.length, 2);
});

test('contact refuses other websites, drops bots and reports a failed delivery', async () => {
  sent = [];
  assert.equal((await post('/contact', '10.0.1.1', message).set('origin', 'https://evil.example')).status, 403);
  assert.equal((await post('/contact', '10.0.1.2', { ...message, email: 'bot@optipower-test.dev', website: 'spam' })).status, 200);
  assert.equal(sent.length, 0);
  resendStatus = 401;
  assert.equal((await post('/contact', '10.0.1.3', { ...message, email: 'fail@optipower-test.dev' })).status, 503);
  resendStatus = 200;
});

test('password reset is emailed 3 times a day, and unknown addresses get the same answers', async () => {
  sent = [];
  const answers = { known: [], unknown: [] };
  for (let turn = 0; turn < 4; turn += 1) {
    for (const [kind, email, net] of [['known', user, 1], ['unknown', 'nobody@optipower-test.dev', 2]]) {
      const { status, body } = await post('/auth/password-reset/request', `10.1.${net}.${turn}`, { email });
      answers[kind].push([status, body]);
    }
  }
  assert.deepEqual(answers.known.map(([status]) => status), [200, 200, 200, 429]);
  assert.deepEqual(answers.known, answers.unknown);
  assert.equal(sent.length, 3);
  assert.equal(sent[0].to, user);
  assert.equal(sent[0].template.id, 'password-reset');
  assert.match(sent[0].template.variables.RESET_LINK, /\/reset-password\?token=/);

  const statuses = [];
  for (let turn = 0; turn < 4; turn += 1) statuses.push((await post('/auth/password-reset/request', '10.2.0.1', { email: `n${turn}@optipower-test.dev` })).status);
  assert.deepEqual(statuses, [200, 200, 200, 429]);
});

test('sample addresses never receive email', async () => {
  sent = [];
  for (const to of ['owner@demo.optipower.local', 'a@example.com', 'a@b.test']) assert.equal((await sendAlertEmail({ to, subject: 's', text: 't' })).status, 'SKIPPED');
  assert.equal(sent.length, 0);
});

test('a temporary failure is retried with the same key, a refusal is not', async () => {
  const email = { to: 'someone@optipower-test.dev', subject: 's', text: 't' };
  sent = [];
  resendStatus = [503, 200];
  assert.equal((await sendAlertEmail(email)).status, 'SENT');
  assert.equal(sent.length, 2);
  assert.ok(sent[0].once);
  assert.equal(sent[0].once, sent[1].once);
  sent = [];
  resendStatus = 403;
  assert.deepEqual(await sendAlertEmail(email), { status: 'FAILED', error: 'Refused' });
  assert.equal(sent.length, 1);
  resendStatus = 200;
});
