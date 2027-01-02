import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import request from 'supertest';

process.env.LOG_LEVEL = 'silent';
const [{ app }, { prisma }] = await Promise.all([
  import('../src/app.js'),
  import('../src/lib/prisma.js'),
]);

const marker = `m8-${randomUUID()}`;
const ownerEmail = `${marker}-owner@example.test`;
const outsiderEmail = `${marker}-outsider@example.test`;
const password = 'safe test password 2026';

function cookieValue(response, name) {
  const cookies = response.headers['set-cookie'] ?? [];
  const entry = cookies.find((cookie) => cookie.startsWith(`${name}=`));
  assert.ok(entry, `expected ${name} cookie`);
  return entry.split(';')[0].slice(name.length + 1);
}

async function waitForOptimizationCompletion(agent, runId) {
  let lastResponse;
  for (let i = 0; i < 150; i += 1) {
    const res = await agent.get(`/api/v1/optimization/${runId}`);
    lastResponse = res;
    if (res.body?.data?.run?.status === 'COMPLETED' || res.body?.data?.run?.status === 'FAILED') {
      return res.body.data.run;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Optimization run did not complete in time: ${JSON.stringify(lastResponse?.body)}`);
}

test('optimization engine validates constraints, executes async, generates explainable recommendations, and enforces tenant isolation', async () => {
  const owner = request.agent(app);
  const outsider = request.agent(app);
  let orgAId;
  let orgBId;

  try {
    const regA = await owner.post('/api/v1/auth/register').send({
      fullName: 'Opt Owner A',
      email: ownerEmail,
      password,
      organizationName: `${marker} Org A`,
    });
    assert.equal(regA.status, 201);
    const csrfA = cookieValue(regA, 'op_csrf');
    orgAId = regA.body.data.activeOrganizationId;

    const regB = await outsider.post('/api/v1/auth/register').send({
      fullName: 'Opt Owner B',
      email: outsiderEmail,
      password,
      organizationName: `${marker} Org B`,
    });
    assert.equal(regB.status, 201);
    const csrfB = cookieValue(regB, 'op_csrf');
    orgBId = regB.body.data.activeOrganizationId;

    const facRes = await owner
      .post('/api/v1/facilities')
      .set('X-CSRF-Token', csrfA)
      .send({
        name: 'Solar Campus',
        address: '500 Microgrid Blvd',
        facilityType: 'COMMERCIAL',
        buildingAreaSqm: 4000,
        operatingSchedule: '24/7',
        energyTariff: 'TOU ($0.14/kWh)',
        gridConnection: '400V / 600 kVA',
        timeZone: 'UTC',
      });
    assert.equal(facRes.status, 201);
    const facilityId = facRes.body.data.facility.id;
    orgAId = facRes.body.data.facility.organizationId;

    // Add solar + battery + generator assets
    await owner.post('/api/v1/assets').set('X-CSRF-Token', csrfA).send({
      facilityId,
      name: 'Rooftop Solar Array',
      assetType: 'SOLAR_PANELS',
      status: 'ONLINE',
      panelCount: 220,
      panelRatingKw: 0.55,
      currentPowerKw: 75,
    });
    await owner.post('/api/v1/assets').set('X-CSRF-Token', csrfA).send({
      facilityId,
      name: 'BESS Bank 1',
      assetType: 'BATTERY_STORAGE',
      status: 'ONLINE',
      capacityKw: 100,
      currentPowerKw: 0,
      batteryChargePct: 10,
      metadata: { energyCapacityKwh: 400 },
    });
    await owner.post('/api/v1/assets').set('X-CSRF-Token', csrfA).send({
      facilityId,
      name: 'Utility Grid Connection',
      assetType: 'GRID_CONNECTION',
      status: 'ONLINE',
      capacityKw: 220,
    });
    await prisma.energyMeasurement.createMany({
      data: Array.from({ length: 12 }, (_, index) => ({
        organizationId: orgAId,
        facilityId,
        dataSource: 'MODELLED',
        consumptionKwh: 15,
        powerDemandKw: 90,
        solarUsedKw: 10,
        batteryDischargeKw: 5,
        generatorKw: 0,
        gridImportKw: 75,
        sourceBreakdownComplete: true,
        recordedAt: new Date(Date.now() - index * 10 * 60 * 1000),
      })),
    });

    // Simulation Lab: test assets drive the simulation and the optimizer, and the saved assets stay untouched
    const savedAssets = await prisma.energyAsset.findMany({ where: { facilityId }, orderBy: { id: 'asc' } });
    const simulate = (assets) => owner.post('/api/v1/monitoring/simulate').set('X-CSRF-Token', csrfA)
      .send({ facilityId, assets, controls: { lightingKw: 50 } });
    const ids = [];
    for (let index = 0; index < 12; index += 1) {
      const sample = await simulate([{ name: 'Test grid', assetType: 'GRID_CONNECTION', status: 'ONLINE', capacityKw: 5 }]);
      assert.equal(sample.status, 201, JSON.stringify(sample.body));
      assert.equal(sample.body.data.measurement.gridImportKw, 5);
      ids.push(sample.body.data.measurement.id);
    }
    assert.equal(await prisma.alert.count({ where: { facilityId, category: 'POWER_OUTAGE' } }), 0, 'a shortage of test assets is not an outage');
    assert.equal((await simulate([{ name: 'Bad', assetType: 'GRID_CONNECTION', status: 'ONLINE', capacityKw: -1 }])).status, 400);
    const labRun = await owner.post('/api/v1/optimization/run').set('X-CSRF-Token', csrfA).send({
      facilityId, name: 'Lab', includeSimulatedData: true, simulatedMeasurementIds: ids,
      simulatedAssets: [{ name: 'Test grid', assetType: 'GRID_CONNECTION', status: 'ONLINE', capacityKw: 5 }],
    });
    assert.equal(labRun.status, 202, JSON.stringify(labRun.body));
    const lab = await waitForOptimizationCompletion(owner, labRun.body.data.run.id);
    assert.equal(lab.assumptions.gridImportLimitKw, 5);
    assert.ok(lab.recommendations.some((item) => item.category === 'UPGRADE_GENERATOR'));
    assert.deepEqual(await prisma.energyAsset.findMany({ where: { facilityId }, orderBy: { id: 'asc' } }), savedAssets);

    // Invalid constraint check: minBatterySocPct >= maxBatterySocPct
    const badRes = await owner
      .post('/api/v1/optimization/run')
      .set('X-CSRF-Token', csrfA)
      .send({
        facilityId,
        minBatterySocPct: 90,
        maxBatterySocPct: 50,
      });
    assert.equal(badRes.status, 400);

    // Queue valid optimization
    const optJobRes = await owner
      .post('/api/v1/optimization/run')
      .set('X-CSRF-Token', csrfA)
      .send({
        facilityId,
        name: 'Peak Shaving & Arbitrage',
        objective: 'BALANCED',
        offPeakRate: 0.08,
        shoulderRate: 0.14,
        peakRate: 0.28,
        peakStartHour: 16,
        peakEndHour: 21,
        maxGridImportKw: 180,
        minBatterySocPct: 15,
        maxBatterySocPct: 95,
      });
    assert.equal(optJobRes.status, 202);
    const optRun = await waitForOptimizationCompletion(owner, optJobRes.body.data.run.id);

    assert.equal(optRun.status, 'COMPLETED', JSON.stringify(optRun));
    assert.equal(optRun.schedule.length, 24);
    assert.ok(optRun.baselineCostUsd >= optRun.optimizedCostUsd);
    assert.ok(optRun.recommendations.length >= 1);
    assert.ok(optRun.assumptions.safetyNotice.includes('never controlled automatically'));

    // Managers cannot mark the work done before a technician submits it.
    const recId = optRun.recommendations[0].id;
    const approveRes = await owner
      .patch(`/api/v1/optimization/recommendations/${recId}`)
      .set('X-CSRF-Token', csrfA)
      .send({ status: 'COMPLETED', reviewNote: 'Schedule approved for tomorrow' });
    assert.equal(approveRes.status, 409);
    assert.equal(approveRes.body.error.code, 'INVALID_RECOMMENDATION_STATE');

    // Cross-tenant isolation checks
    const crossGet = await outsider.get(`/api/v1/optimization/${optRun.id}`);
    assert.equal(crossGet.status, 404);

    const crossPatch = await outsider
      .patch(`/api/v1/optimization/recommendations/${recId}`)
      .set('X-CSRF-Token', csrfB)
      .send({ status: 'REJECTED' });
    assert.equal(crossPatch.status, 404);
  } finally {
    if (orgAId) await prisma.organization.deleteMany({ where: { id: orgAId } });
    if (orgBId) await prisma.organization.deleteMany({ where: { id: orgBId } });
    await prisma.user.deleteMany({ where: { email: { in: [ownerEmail, outsiderEmail] } } });
  }
});

after(async () => {
  await prisma.$disconnect();
});
