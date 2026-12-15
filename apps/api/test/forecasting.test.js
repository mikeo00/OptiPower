import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import request from 'supertest';

process.env.LOG_LEVEL = 'silent';
const [{ app }, { prisma }] = await Promise.all([
  import('../src/app.js'),
  import('../src/lib/prisma.js'),
]);

const marker = `m7-${randomUUID()}`;
const ownerEmail = `${marker}-owner@example.test`;
const outsiderEmail = `${marker}-outsider@example.test`;
const password = 'safe test password 2026';

function cookieValue(response, name) {
  const cookies = response.headers['set-cookie'] ?? [];
  const entry = cookies.find((cookie) => cookie.startsWith(`${name}=`));
  assert.ok(entry, `expected ${name} cookie`);
  return entry.split(';')[0].slice(name.length + 1);
}

async function waitForForecastCompletion(agent, runId) {
  for (let i = 0; i < 30; i += 1) {
    const res = await agent.get(`/api/v1/forecasting/${runId}`);
    if (res.body?.data?.run?.status === 'COMPLETED' || res.body?.data?.run?.status === 'FAILED') {
      return res.body.data.run;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('Forecast run did not complete in time');
}

test('forecasting jobs execute asynchronously, distinguish simulated vs model origin, calculate error, and enforce tenant isolation', async () => {
  const owner = request.agent(app);
  const outsider = request.agent(app);
  let orgAId;
  let orgBId;

  try {
    const regA = await owner.post('/api/v1/auth/register').send({
      fullName: 'Forecast Owner A',
      email: ownerEmail,
      password,
      organizationName: `${marker} Org A`,
    });
    assert.equal(regA.status, 201);
    const csrfA = cookieValue(regA, 'op_csrf');
    orgAId = regA.body.data.activeOrganizationId;

    const regB = await outsider.post('/api/v1/auth/register').send({
      fullName: 'Forecast Owner B',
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
        name: 'North Plant',
        address: '100 Forecast Way',
        facilityType: 'FACTORY',
        buildingAreaSqm: 3000,
        operatingSchedule: '24/7',
        energyTariff: 'Industrial ($0.12/kWh)',
        gridConnection: '400V / 800 kVA',
        timeZone: 'UTC',
      });
    assert.equal(facRes.status, 201);
    const facilityId = facRes.body.data.facility.id;
    orgAId = facRes.body.data.facility.organizationId;

    // 1. With zero measurements, requesting BASELINE should transparently fall back to SIMULATED
    const simJobRes = await owner
      .post('/api/v1/forecasting/run')
      .set('X-CSRF-Token', csrfA)
      .send({
        facilityId,
        granularity: 'HOURLY',
        horizonCount: 12,
        algorithm: 'SEASONAL_MOVING_AVG',
      });
    assert.equal(simJobRes.status, 202);
    const simRun = await waitForForecastCompletion(owner, simJobRes.body.data.run.id);
    assert.equal(simRun.status, 'COMPLETED');
    assert.equal(simRun.origin, 'SIMULATED');
    assert.equal(simRun.points.length, 12);
    assert.equal(simRun.assumptions.fallbackApplied, true);

    // 2. Seed 8 hourly measurements so MODEL forecast & backtest error metrics run on real history
    const now = Date.now();
    const measurements = Array.from({ length: 8 }, (_, idx) => ({
      organizationId: orgAId,
      facilityId,
      dataSource: 'SENSOR',
      consumptionKwh: 120 + idx * 5,
      powerDemandKw: 120 + idx * 5,
      renewableKw: 25,
      gridImportKw: 95 + idx * 5,
      recordedAt: new Date(now - (8 - idx) * 60 * 60 * 1000),
    }));
    await prisma.energyMeasurement.createMany({ data: measurements });

    const modelJobRes = await owner
      .post('/api/v1/forecasting/run')
      .set('X-CSRF-Token', csrfA)
      .send({
        facilityId,
        granularity: 'HOURLY',
        horizonCount: 24,
        algorithm: 'EXPONENTIAL_SMOOTHING',
      });
    assert.equal(modelJobRes.status, 202);
    const modelRun = await waitForForecastCompletion(owner, modelJobRes.body.data.run.id);
    assert.equal(modelRun.status, 'COMPLETED');
    assert.equal(modelRun.origin, 'MODEL');
    assert.equal(modelRun.points.length, 24);
    assert.ok(modelRun.forecastedTotalKwh > 0);
    assert.ok(modelRun.forecastedCostUsd > 0);
    assert.ok(modelRun.maeKwh !== null);
    assert.ok(modelRun.mapePct !== null);

    // 3. Cross-tenant isolation check
    const crossTenantGet = await outsider.get(`/api/v1/forecasting/${modelRun.id}`);
    assert.equal(crossTenantGet.status, 404);
  } finally {
    if (orgAId) await prisma.organization.deleteMany({ where: { id: orgAId } });
    if (orgBId) await prisma.organization.deleteMany({ where: { id: orgBId } });
    await prisma.user.deleteMany({ where: { email: { in: [ownerEmail, outsiderEmail] } } });
  }
});

after(async () => {
  await prisma.$disconnect();
});
