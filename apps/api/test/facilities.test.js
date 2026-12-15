import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import request from 'supertest';

process.env.LOG_LEVEL = 'silent';
const [{ app }, { prisma }] = await Promise.all([
  import('../src/app.js'),
  import('../src/lib/prisma.js'),
]);

const marker = `m4-${randomUUID()}`;
const ownerEmail = `${marker}-owner@example.test`;
const outsiderEmail = `${marker}-outsider@example.test`;
const password = 'safe test password 2026';

function cookieValue(response, name) {
  const cookies = response.headers['set-cookie'] ?? [];
  const entry = cookies.find((cookie) => cookie.startsWith(`${name}=`));
  assert.ok(entry, `expected ${name} cookie`);
  return entry.split(';')[0].slice(name.length + 1);
}

test('facility CRUD, search/filter, assignments, dashboard, and tenant isolation', async () => {
  const owner = request.agent(app);
  const outsider = request.agent(app);
  let orgAId;
  let orgBId;

  try {
    const regA = await owner.post('/api/v1/auth/register').send({
      fullName: 'Facility Owner A',
      email: ownerEmail,
      password,
      organizationName: `${marker} Org A`,
    });
    assert.equal(regA.status, 201);
    const csrfA = cookieValue(regA, 'op_csrf');
    orgAId = regA.body.data.activeOrganizationId;

    const regB = await outsider.post('/api/v1/auth/register').send({
      fullName: 'Facility Owner B',
      email: outsiderEmail,
      password,
      organizationName: `${marker} Org B`,
    });
    assert.equal(regB.status, 201);
    const csrfB = cookieValue(regB, 'op_csrf');
    orgBId = regB.body.data.activeOrganizationId;

    // Create facility
    const created = await owner
      .post('/api/v1/facilities')
      .set('X-CSRF-Token', csrfA)
      .send({
        name: 'North Solar Plant',
        address: '100 Industrial Pkwy',
        facilityType: 'FACTORY',
        buildingAreaSqm: 4500,
        operatingSchedule: '24/7',
        energyTariff: 'Industrial Peak ($0.12/kWh)',
        gridConnection: '11kV / 1.5 MVA',
        timeZone: 'UTC',
        latitude: 33.89,
        longitude: 35.5,
      });
    assert.equal(created.status, 201);
    const facilityId = created.body.data.facility.id;

    // List with search & filter
    const listMatch = await owner.get('/api/v1/facilities?search=North&type=FACTORY');
    assert.equal(listMatch.status, 200);
    assert.equal(listMatch.body.data.facilities.length, 1);

    const listMiss = await owner.get('/api/v1/facilities?type=HOSPITAL');
    assert.equal(listMiss.status, 200);
    assert.equal(listMiss.body.data.facilities.length, 0);

    // Facility detail dashboard
    const detail = await owner.get(`/api/v1/facilities/${facilityId}`);
    assert.equal(detail.status, 200);
    assert.equal(detail.body.data.facility.name, 'North Solar Plant');
    assert.ok(Array.isArray(detail.body.data.dashboard.history));
    assert.ok(Array.isArray(detail.body.data.dashboard.assets));

    // Update facility
    const updated = await owner
      .patch(`/api/v1/facilities/${facilityId}`)
      .set('X-CSRF-Token', csrfA)
      .send({ name: 'North Solar Plant V2' });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.data.facility.name, 'North Solar Plant V2');

    // Assign owner as manager
    const assign = await owner
      .put(`/api/v1/facilities/${facilityId}/assignments`)
      .set('X-CSRF-Token', csrfA)
      .send({
        assignments: [{ userId: regA.body.data.user.id, role: 'MANAGER' }],
      });
    assert.equal(assign.status, 200);
    assert.equal(assign.body.data.facility.assignments.length, 1);

    // Cross-tenant isolation: Org B cannot read, update, or delete Org A's facility
    const crossRead = await outsider.get(`/api/v1/facilities/${facilityId}`);
    assert.equal(crossRead.status, 404);

    const crossDelete = await outsider
      .delete(`/api/v1/facilities/${facilityId}`)
      .set('X-CSRF-Token', csrfB);
    assert.equal(crossDelete.status, 404);

    // Delete facility
    const deleted = await owner
      .delete(`/api/v1/facilities/${facilityId}`)
      .set('X-CSRF-Token', csrfA);
    assert.equal(deleted.status, 200);
    assert.equal(deleted.body.data.deletedId, facilityId);
  } finally {
    await prisma.organization.deleteMany({
      where: { id: { in: [orgAId, orgBId].filter(Boolean) } },
    });
    await prisma.user.deleteMany({
      where: { email: { in: [ownerEmail, outsiderEmail] } },
    });
  }
});

after(async () => {
  await prisma.$disconnect();
});
