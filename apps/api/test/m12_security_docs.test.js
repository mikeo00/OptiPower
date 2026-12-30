import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import request from 'supertest';

process.env.LOG_LEVEL = 'silent';
const [{ app }, { prisma }] = await Promise.all([
  import('../src/app.js'),
  import('../src/lib/prisma.js'),
]);

const marker = `m12-${randomUUID()}`;
const ownerEmail = `${marker}-owner@example.test`;
const analystEmail = `${marker}-analyst@example.test`;
const password = 'safe test password 2026';

function cookieValue(response, name) {
  const cookies = response.headers['set-cookie'] ?? [];
  const entry = cookies.find((cookie) => cookie.startsWith(`${name}=`));
  assert.ok(entry, `expected ${name} cookie`);
  return entry.split(';')[0].slice(name.length + 1);
}

test('the API docs list exactly the real routes, with path parameters and JSON errors', async () => {
  const real = [];
  for (const layer of app._router.stack.filter((item) => item.name === 'router')) {
    const base = layer.regexp.source.replace('^', '').replace('\\/?(?=\\/|$)', '').replaceAll('\\', '').replace('/api/v1', '');
    for (const { route } of layer.handle.stack.filter((item) => item.route)) {
      const path = `${base}${route.path === '/' ? '' : route.path}`.replace(/:(\w+)/g, '{$1}');
      for (const method of Object.keys(route.methods)) real.push(`${method} ${path}`);
    }
  }
  const { paths, components } = (await request(app).get('/api/v1/openapi.json')).body;
  const documented = Object.entries(paths).flatMap(([path, operations]) => Object.keys(operations).map((method) => `${method} ${path}`));
  assert.ok(real.length > 80);
  assert.deepEqual(documented.sort(), real.sort());

  for (const [path, operations] of Object.entries(paths)) {
    for (const operation of Object.values(operations)) {
      assert.deepEqual(operation.parameters.filter((item) => item.in === 'path').map((item) => item.name), [...path.matchAll(/\{(\w+)\}/g)].map((match) => match[1]));
      for (const response of Object.values(operation.responses)) if (response.$ref) assert.ok(components.responses[response.$ref.split('/').at(-1)], response.$ref);
    }
  }
});

test('every error is JSON with its status, code and message', async () => {
  const check = (response, status, code) => {
    assert.equal(response.status, status);
    assert.equal(response.body.success, false);
    assert.equal(response.body.error.status, status);
    assert.equal(response.body.error.code, code);
    assert.ok(response.body.error.message);
  };
  const login = () => request(app).post('/api/v1/auth/login').set('content-type', 'application/json');
  check(await request(app).get('/api/v1/nope'), 404, 'NOT_FOUND');
  check(await request(app).get('/api/v1/facilities'), 401, 'UNAUTHENTICATED');
  check(await login().send('{bad'), 400, 'INVALID_JSON');
  check(await login().send('{}'), 400, 'VALIDATION_ERROR');
  check(await login().send(JSON.stringify({ email: 'x'.repeat(1_100_000) })), 413, 'PAYLOAD_TOO_LARGE');
});

test('M12 OpenAPI spec, Swagger UI, system health, security headers, audit logs, and RBAC enforcement', async () => {
  const owner = request.agent(app);
  const analyst = request.agent(app);
  let orgId;

  try {
    // 1. OpenAPI spec, Swagger UI & System Health
    const specRes = await request(app).get('/api/v1/openapi.json');
    assert.equal(specRes.status, 200);
    assert.equal(specRes.body.openapi, '3.0.3');
    assert.ok(specRes.body.paths['/forecasting/run']);
    assert.ok(specRes.body.paths['/optimization/run']);
    assert.ok(specRes.body.paths['/alerts']);
    assert.ok(specRes.body.paths['/reports/generate']);
    assert.ok(specRes.body.paths['/support/tickets']);

    const docsRes = await request(app).get('/api/v1/docs/');
    assert.equal(docsRes.status, 200);
    assert.match(docsRes.text, /swagger-ui/i);

    const anonymousSysRes = await request(app).get('/api/v1/health/system');
    assert.equal(anonymousSysRes.status, 401);
    assert.ok(anonymousSysRes.headers['x-content-type-options'] === 'nosniff');

    // 2. Register Owner + invite Analyst for RBAC & AuditLog checks
    const regRes = await owner.post('/api/v1/auth/register').send({
      fullName: 'Security Owner',
      email: ownerEmail,
      password,
      organizationName: `${marker} Org`,
    });
    const sysRes = await owner.get('/api/v1/health/system');
    assert.equal(sysRes.status, 200);
    assert.equal(sysRes.body.data.status, 'ok');
    assert.ok(typeof sysRes.body.data.failedJobsLast24h.total === 'number');
    assert.equal(regRes.status, 201);
    const csrfOwner = cookieValue(regRes, 'op_csrf');
    orgId = regRes.body.data.organization?.id ?? regRes.body.data.activeOrganizationId;

    const orgList = await owner.get('/api/v1/organizations');
    orgId = orgList.body.data.organizations[0].id;

    const inviteRes = await owner
      .post(`/api/v1/organizations/${orgId}/invitations`)
      .set('X-CSRF-Token', csrfOwner)
      .send({ email: analystEmail, role: 'ANALYST' });
    assert.equal(inviteRes.status, 201);
    const inviteToken = inviteRes.body.data.invitationToken;

    const analystReg = await analyst.post('/api/v1/auth/register').send({
      fullName: 'Security Analyst',
      email: analystEmail,
      password,
    });
    assert.equal(analystReg.status, 201);
    const analystCsrf = cookieValue(analystReg, 'op_csrf');

    const acceptRes = await analyst
      .post('/api/v1/organizations/invitations/accept')
      .set('X-CSRF-Token', analystCsrf)
      .send({ token: inviteToken });
    assert.equal(acceptRes.status, 200);

    // 3. RBAC: Analyst cannot access /audit-logs (OWNER, MANAGER, SUPPORT only)
    const analystAudit = await analyst.get('/api/v1/audit-logs');
    assert.equal(analystAudit.status, 403);

    // 4. Create and resolve an alert -> verify AuditLog entry is recorded and readable by Owner
    const alertRes = await owner
      .post('/api/v1/alerts')
      .set('X-CSRF-Token', csrfOwner)
      .send({
        category: 'EQUIPMENT_FAILURE',
        severity: 'CRITICAL',
        title: 'Audit test alert',
        message: 'Testing audit trail persistence',
      });
    assert.equal(alertRes.status, 201);
    const alertId = alertRes.body.data.alert.id;

    await owner
      .patch(`/api/v1/alerts/${alertId}/resolve`)
      .set('X-CSRF-Token', csrfOwner);

    const ownerAudit = await owner.get('/api/v1/audit-logs');
    assert.equal(ownerAudit.status, 200);
    assert.ok(ownerAudit.body.data.logs.some((l) => l.action === 'ALERT_RESOLVED' && l.resourceId === alertId));
  } finally {
    if (orgId) await prisma.organization.deleteMany({ where: { id: orgId } });
    await prisma.user.deleteMany({ where: { email: { in: [ownerEmail, analystEmail] } } });
  }
});

after(async () => {
  await prisma.$disconnect();
});
