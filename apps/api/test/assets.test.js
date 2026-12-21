import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import request from 'supertest';

process.env.LOG_LEVEL = 'silent';
const [{ app }, { prisma }] = await Promise.all([
  import('../src/app.js'),
  import('../src/lib/prisma.js'),
]);

const marker = `m5-${randomUUID()}`;
const ownerEmail = `${marker}-owner@example.test`;
const outsiderEmail = `${marker}-outsider@example.test`;
const password = 'safe test password 2026';

function cookieValue(response, name) {
  const cookies = response.headers['set-cookie'] ?? [];
  const entry = cookies.find((cookie) => cookie.startsWith(`${name}=`));
  assert.ok(entry, `expected ${name} cookie`);
  return entry.split(';')[0].slice(name.length + 1);
}

test('energy asset CRUD, diagram persistence, and cross-tenant isolation', async () => {
  const owner = request.agent(app);
  const outsider = request.agent(app);
  let orgAId;
  let orgBId;

  try {
    const regA = await owner.post('/api/v1/auth/register').send({
      fullName: 'Asset Owner A',
      email: ownerEmail,
      password,
      organizationName: `${marker} Org A`,
    });
    assert.equal(regA.status, 201);
    const csrfA = cookieValue(regA, 'op_csrf');
    orgAId = regA.body.data.activeOrganizationId;

    const regB = await outsider.post('/api/v1/auth/register').send({
      fullName: 'Asset Owner B',
      email: outsiderEmail,
      password,
      organizationName: `${marker} Org B`,
    });
    assert.equal(regB.status, 201);
    orgBId = regB.body.data.activeOrganizationId;

    const facRes = await owner
      .post('/api/v1/facilities')
      .set('X-CSRF-Token', csrfA)
      .send({
        name: 'East Plant',
        address: '200 Energy Way',
        facilityType: 'INDUSTRIAL',
        buildingAreaSqm: 6000,
        operatingSchedule: '24/7',
        energyTariff: 'Industrial ($0.11/kWh)',
        gridConnection: '11kV / 2 MVA',
        timeZone: 'UTC',
      });
    assert.equal(facRes.status, 201);
    const facilityId = facRes.body.data.facility.id;

    // Create asset
    const createdAsset = await owner
      .post('/api/v1/assets')
      .set('X-CSRF-Token', csrfA)
      .send({
        facilityId,
        name: 'Roof PV Array 1',
        assetType: 'SOLAR_PANELS',
        status: 'ONLINE',
        panelCount: 364,
        panelRatingKw: 0.55,
        currentPowerKw: 135,
      });
    assert.equal(createdAsset.status, 201);
    const assetId = createdAsset.body.data.asset.id;

    // Get asset history
    const detail = await owner.get(`/api/v1/assets/${assetId}`);
    assert.equal(detail.status, 200);
    assert.equal(detail.body.data.history.length, 0);

    // Save diagram
    const saveDiagram = await owner
      .put(`/api/v1/assets/diagrams/${facilityId}`)
      .set('X-CSRF-Token', csrfA)
      .send({
        nodes: [
          {
            id: assetId,
            type: 'energyAsset',
            position: { x: 100, y: 120 },
            data: { label: 'Solar', assetType: 'SOLAR_PANELS', status: 'ONLINE', capacityKw: 200, currentPowerKw: 135 },
          },
          {
            id: 'diagram-node-n2',
            type: 'energyAsset',
            position: { x: 380, y: 120 },
            data: { diagramOnly: true, label: 'Main Bus', assetType: 'MAIN_DISTRIBUTION', status: 'ONLINE', capacityKw: 400, currentPowerKw: 135 },
          },
        ],
        edges: [{ id: 'e1', source: assetId, target: 'diagram-node-n2', animated: true, label: '135 kW →' }],
      });
    assert.equal(saveDiagram.status, 200);
    assert.equal(saveDiagram.body.data.diagram.nodes.length, 2);

    // Reload diagram
    const getDiagram = await owner.get(`/api/v1/assets/diagrams/${facilityId}`);
    assert.equal(getDiagram.status, 200);
    assert.equal(getDiagram.body.data.diagram.edges.length, 1);

    // Cross-tenant isolation
    const crossAsset = await outsider.get(`/api/v1/assets/${assetId}`);
    assert.equal(crossAsset.status, 404);

    const crossDiagram = await outsider.get(`/api/v1/assets/diagrams/${facilityId}`);
    assert.equal(crossDiagram.status, 404);

    // Delete asset
    const deleted = await owner
      .delete(`/api/v1/assets/${assetId}`)
      .set('X-CSRF-Token', csrfA);
    assert.equal(deleted.status, 200);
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
