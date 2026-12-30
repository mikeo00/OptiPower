import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import request from 'supertest';
process.env.LOG_LEVEL = 'silent';
// Even when a developer has a real key, this test reads the reset link from the reply.
process.env.RESEND_API_KEY = '';
const [{ app }, { prisma }] = await Promise.all([import('../src/app.js'), import('../src/lib/prisma.js')]);

const marker = `m2-${randomUUID()}`;
const ownerEmail = `${marker}-owner@example.test`;
const analystEmail = `${marker}-analyst@example.test`;
const outsiderEmail = `${marker}-outsider@example.test`;
const password = 'safe test password 2026';

function cookieValue(response, name) {
  const cookies = response.headers['set-cookie'] ?? [];
  const entry = cookies.find((cookie) => cookie.startsWith(`${name}=`));
  assert.ok(entry, `expected ${name} cookie`);
  return entry.split(';')[0].slice(name.length + 1);
}

test('registration, sessions, invitations, RBAC, tenant isolation, refresh rotation and password reset', async () => {
  const owner = request.agent(app);
  const analyst = request.agent(app);
  const outsider = request.agent(app);
  let organizationId;

  try {
    const registration = await owner.post('/api/v1/auth/register').send({
      fullName: 'OptiPower Test Owner',
      email: ownerEmail,
      password,
      organizationName: `${marker} organization`,
    });
    assert.equal(registration.status, 201);
    organizationId = registration.body.data.organization.id;
    const initialCsrf = cookieValue(registration, 'op_csrf');
    const initialRefreshToken = cookieValue(registration, 'op_refresh');

    const me = await owner.get('/api/v1/auth/me');
    assert.equal(me.status, 200);
    assert.equal(me.body.data.role, 'OWNER');
    assert.equal(me.body.data.organizations.length, 1);

    const rotated = await owner.post('/api/v1/auth/refresh').set('x-csrf-token', initialCsrf);
    assert.equal(rotated.status, 200);
    assert.notEqual(cookieValue(rotated, 'op_refresh'), initialRefreshToken);
    const replay = await request(app).post('/api/v1/auth/refresh')
      .set('Cookie', `op_refresh=${initialRefreshToken}; op_csrf=${initialCsrf}`)
      .set('x-csrf-token', initialCsrf);
    assert.equal(replay.status, 401);

    const refreshedCsrf = cookieValue(rotated, 'op_csrf');
    const csrfRejected = await owner.post(`/api/v1/organizations/${organizationId}/facilities`).send({ name: 'Missing CSRF' });
    assert.equal(csrfRejected.status, 403);
    assert.equal(csrfRejected.body.error.code, 'CSRF_VALIDATION_FAILED');
    const firstFacility = await owner.post(`/api/v1/organizations/${organizationId}/facilities`)
      .set('x-csrf-token', refreshedCsrf).send({ name: 'First tenant facility' });
    assert.equal(firstFacility.status, 201);

    const invitation = await owner.post(`/api/v1/organizations/${organizationId}/invitations`)
      .set('x-csrf-token', refreshedCsrf).send({ email: analystEmail, role: 'ANALYST' });
    assert.equal(invitation.status, 201);
    const inviteToken = invitation.body.data.invitationToken;

    const analystRegistration = await analyst.post('/api/v1/auth/register').send({
      fullName: 'OptiPower Test Analyst', email: analystEmail, password, invitationToken: inviteToken,
    });
    assert.equal(analystRegistration.status, 201);
    assert.equal(analystRegistration.body.data.organization.id, organizationId);
    const analystMe = await analyst.get('/api/v1/auth/me');
    assert.equal(analystMe.body.data.role, 'ANALYST');
    const analystCsrf = cookieValue(analystRegistration, 'op_csrf');
    const forbiddenCreate = await analyst.post(`/api/v1/organizations/${organizationId}/facilities`)
      .set('x-csrf-token', analystCsrf).send({ name: 'Unauthorized facility' });
    assert.equal(forbiddenCreate.status, 403);
    assert.equal(forbiddenCreate.body.error.code, 'ROLE_FORBIDDEN');
    const analystMemberAccess = await analyst.get(`/api/v1/organizations/${organizationId}/members`);
    assert.equal(analystMemberAccess.status, 403);
    const members = await owner.get(`/api/v1/organizations/${organizationId}/members`);
    assert.equal(members.status, 200);
    const analystMember = members.body.data.members.find((member) => member.user.email === analystEmail);
    assert.ok(analystMember);
    const removeLastOwner = await owner.delete(`/api/v1/organizations/${organizationId}/members/${registration.body.data.user.id}`)
      .set('x-csrf-token', refreshedCsrf);
    assert.equal(removeLastOwner.status, 409);
    const removed = await owner.delete(`/api/v1/organizations/${organizationId}/members/${analystMember.user.id}`)
      .set('x-csrf-token', refreshedCsrf);
    assert.equal(removed.status, 200);
    const removedTenantAccess = await analyst.get(`/api/v1/organizations/${organizationId}/facilities`);
    assert.equal(removedTenantAccess.status, 401);

    const otherOrganization = await owner.post('/api/v1/organizations')
      .set('x-csrf-token', refreshedCsrf).send({ name: `${marker} second organization` });
    assert.equal(otherOrganization.status, 201);
    const crossTenant = await owner.get(`/api/v1/organizations/${organizationId}/facilities`);
    assert.equal(crossTenant.status, 403);
    assert.equal(crossTenant.body.error.code, 'TENANT_ACCESS_DENIED');

    const outsiderRegistration = await outsider.post('/api/v1/auth/register').send({
      fullName: 'OptiPower Test Outsider', email: outsiderEmail, password, organizationName: `${marker} outsider organization`,
    });
    assert.equal(outsiderRegistration.status, 201);
    const outsiderFacilities = await outsider.get(`/api/v1/organizations/${organizationId}/facilities`);
    assert.equal(outsiderFacilities.status, 403);

    const resetRequest = await owner.post('/api/v1/auth/password-reset/request').send({ email: ownerEmail });
    assert.equal(resetRequest.status, 200);
    const resetToken = resetRequest.body.data.resetToken;
    assert.ok(resetToken);
    const reset = await owner.post('/api/v1/auth/password-reset/complete').send({ token: resetToken, password: 'another safe test password 2026' });
    assert.equal(reset.status, 200);
    const revokedSession = await owner.get('/api/v1/auth/me');
    assert.equal(revokedSession.status, 401);

    const loginAgent = request.agent(app);
    const loggedIn = await loginAgent.post('/api/v1/auth/login').send({ email: ownerEmail, password: 'another safe test password 2026' });
    assert.equal(loggedIn.status, 200);
    const cleanLogout = await loginAgent.post('/api/v1/auth/logout').set('x-csrf-token', cookieValue(loggedIn, 'op_csrf'));
    assert.equal(cleanLogout.status, 200);
  } finally {
    await prisma.organization.deleteMany({ where: { name: { startsWith: marker } } });
    await prisma.user.deleteMany({ where: { email: { startsWith: marker } } });
  }
});

after(async () => { await prisma.$disconnect(); });
