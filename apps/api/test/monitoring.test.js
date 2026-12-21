import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import request from 'supertest';

process.env.LOG_LEVEL = 'silent';
const [{ app }, { prisma }] = await Promise.all([
  import('../src/app.js'),
  import('../src/lib/prisma.js'),
]);

const marker = `m6-${randomUUID()}`;
const ownerEmail = `${marker}-owner@example.test`;
const outsiderEmail = `${marker}-outsider@example.test`;
const password = 'safe test password 2026';

function cookieValue(response, name) {
  const cookies = response.headers['set-cookie'] ?? [];
  const entry = cookies.find((cookie) => cookie.startsWith(`${name}=`));
  assert.ok(entry, `expected ${name} cookie`);
  return entry.split(';')[0].slice(name.length + 1);
}

test('monitoring measurements, simulated data tagging, anomaly detection, disconnected sensors, and tenant isolation', async () => {
  const owner = request.agent(app);
  const outsider = request.agent(app);
  let orgAId;
  let orgBId;

  try {
    const regA = await owner.post('/api/v1/auth/register').send({
      fullName: 'Monitor Owner A',
      email: ownerEmail,
      password,
      organizationName: `${marker} Org A`,
    });
    assert.equal(regA.status, 201);
    const csrfA = cookieValue(regA, 'op_csrf');
    orgAId = regA.body.data.activeOrganizationId;

    const regB = await outsider.post('/api/v1/auth/register').send({
      fullName: 'Monitor Owner B',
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
        name: 'South Hub',
        address: '300 Grid Ave',
        facilityType: 'COMMERCIAL',
        buildingAreaSqm: 2500,
        operatingSchedule: '24/7',
        energyTariff: 'Commercial ($0.14/kWh)',
        gridConnection: '400V / 500 kVA',
        timeZone: 'UTC',
      });
    assert.equal(facRes.status, 201);
    const facilityId = facRes.body.data.facility.id;

    // Create an OFFLINE asset and verify healthy telemetry is rejected
    const offlineAssetRes = await owner
      .post('/api/v1/assets')
      .set('X-CSRF-Token', csrfA)
      .send({
        facilityId,
        name: 'Disconnected Meter',
        assetType: 'ENERGY_METER',
        status: 'OFFLINE',
        capacityKw: 200,
        currentPowerKw: 0,
      });
    assert.equal(offlineAssetRes.status, 201);
    const offlineAssetId = offlineAssetRes.body.data.asset.id;

    const rejected = await owner
      .post('/api/v1/monitoring/measurements')
      .set('X-CSRF-Token', csrfA)
      .send({
        facilityId,
        assetId: offlineAssetId,
        dataSource: 'SENSOR',
        consumptionKwh: 20,
        powerDemandKw: 80,
      });
    assert.equal(rejected.status, 409);

    // Record normal sensor measurement
    const normal = await owner
      .post('/api/v1/monitoring/measurements')
      .set('X-CSRF-Token', csrfA)
      .send({
        facilityId,
        dataSource: 'SENSOR',
        consumptionKwh: 30,
        powerDemandKw: 120,
        voltageV: 230,
        currentA: 173,
        renewableKw: 35,
      });
    assert.equal(normal.status, 201);
    assert.equal(normal.body.data.measurement.isAnomaly, false);
    assert.equal(normal.body.data.measurement.gridImportKw, 0);
    assert.equal(normal.body.data.measurement.sourceBreakdownComplete, false);

    // Simulate spike -> tagged SIMULATED + anomaly detected
    const spike = await owner
      .post('/api/v1/monitoring/simulate')
      .set('X-CSRF-Token', csrfA)
      .send({ facilityId, spike: true });
    assert.equal(spike.status, 201, JSON.stringify(spike.body));
    assert.equal(spike.body.data.measurement.dataSource, 'SIMULATED');
    assert.equal(spike.body.data.measurement.isAnomaly, true);
    assert.equal(spike.body.data.measurement.gridImportKw, 0);
    assert.ok(spike.body.data.unservedKw > 0);

    // Query overview
    const overview = await owner.get(`/api/v1/monitoring/overview?facilityId=${facilityId}&range=24h`);
    assert.equal(overview.status, 200);
    assert.equal(overview.body.data.live.measurementCount, 1);
    assert.equal(overview.body.data.live.hasSimulatedData, true);
    assert.equal(overview.body.data.anomalies.length, 0);

    // Cross-tenant isolation: Org B sees 0 measurements
    const outsiderOverview = await outsider.get('/api/v1/monitoring/overview?range=24h');
    assert.equal(outsiderOverview.status, 200);
    assert.equal(outsiderOverview.body.data.live.measurementCount, 0);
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
