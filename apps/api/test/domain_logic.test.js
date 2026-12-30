import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import request from 'supertest';
import { app } from '../src/app.js';
import { prisma } from '../src/lib/prisma.js';
import { buildFacilityLiveEstimate } from '../src/services/facilityEstimateService.js';
import { telemetryProviders } from '../src/services/telemetryProviders.js';

function extractCookie(res, name) {
  const raw = res.headers['set-cookie'] ?? [];
  const prefix = `${name}=`;
  const hit = raw.find((c) => c.startsWith(prefix));
  return hit ? hit.slice(prefix.length).split(';')[0] : '';
}

test('SIMULATED solar charges battery during daytime surplus and produces 0 solar at night', () => {
  const supply = [
    { assetType: 'SOLAR_PANELS', capacityKw: 200, status: 'ONLINE' },
    { assetType: 'BATTERY_STORAGE', capacityKw: 50, status: 'ONLINE', metadata: { energyCapacityKwh: 100 }, batteryChargePct: 40 },
  ];

  const noon = telemetryProviders.SIMULATED.generate({
    estimatedLoadKw: 20,
    supply,
    hour: 12,
    minute: 0,
    dayOfYear: 172,
    batteryEnergyKwh: 100,
    batteryPowerKw: 50,
    batterySocPct: 40,
    intervalHours: 1,
    gridAvailable: false,
  });
  assert.ok(noon.renewableKw > 100, `Expected daytime solar > 100 kW, got ${noon.renewableKw}`);
  assert.ok(noon.batterySocPct > 40, `Expected solar surplus to charge battery above 40%, got ${noon.batterySocPct}`);
  assert.equal(noon.gridImportKw, 0);
  assert.equal(noon.unservedKw, 0);

  const midnight = telemetryProviders.SIMULATED.generate({
    estimatedLoadKw: 20,
    supply,
    hour: 0,
    minute: 0,
    dayOfYear: 172,
    batteryEnergyKwh: 100,
    batteryPowerKw: 50,
    batterySocPct: 0,
    intervalHours: 1,
    gridAvailable: false,
  });
  assert.equal(midnight.renewableKw, 0);
  assert.ok(midnight.unservedKw > 0, 'Without grid/generator/charged battery at night, demand should be unserved');
});

test('buildFacilityLiveEstimate isolates PENDING provider and preserves provider battery SoC across 24h projection', async () => {
  const baseFacility = {
    id: 'fac-test',
    cityName: '',
    facilityType: 'COMMERCIAL',
    operatingSchedule: '24/7',
    timeZone: 'UTC',
    estimatedBaseLoadKw: 40,
    zones: { hvacKw: 10, lightingKw: 5 },
    gridConnection: '3-Phase 400V / approx. 200 kW',
    providerId: 'prov-1',
    providerTariffPlan: { maxGridCapacityKw: 200 },
    provider: {
      name: 'Test Utility',
      supplyAssets: [
        { assetType: 'BATTERY_STORAGE', capacityKw: 80, status: 'ONLINE', metadata: { energyCapacityKwh: 160 }, batteryChargePct: 60 },
        { assetType: 'GRID_CONNECTION', capacityKw: 200, status: 'ONLINE' },
      ],
    },
  };

  const pendingEstimate = await buildFacilityLiveEstimate(
    { ...baseFacility, providerConnectionStatus: 'PENDING' },
    []
  );
  assert.equal(pendingEstimate.current.providerAvailable, false);
  assert.ok(pendingEstimate.current.unservedKw > 0, 'PENDING provider must not supply power');

  const approvedFacility = {
    ...baseFacility,
    providerConnectionStatus: 'APPROVED',
    provider: {
      name: 'Test Utility',
      supplyAssets: structuredClone(baseFacility.provider.supplyAssets),
    },
  };
  const approvedEstimate = await buildFacilityLiveEstimate(approvedFacility, []);
  assert.equal(approvedEstimate.current.providerAvailable, true);
  assert.equal(approvedEstimate.current.unservedKw, 0);
  assert.equal(approvedEstimate.hourly.length, 24);
  // The current charge is one 10-minute step from the saved one, not tomorrow's projection, and an estimate saves nothing.
  assert.equal(approvedFacility.provider.supplyAssets[0].batteryChargePct, 60);
  const oneStepPct = approvedEstimate.current.providerBatteryKw / 6 / 0.9 / 160 * 100; // discharging loses 10%
  assert.ok(Math.abs(approvedEstimate.current.providerBatterySocPct - (60 - oneStepPct)) < 0.01, `Expected one step below 60%, got ${approvedEstimate.current.providerBatterySocPct}%`);
});

test('NATURAL_GAS_GENERATOR & EQUIPMENT_LOAD asset creation succeeds and GET /optimization respects APPROVED provider', async () => {
  const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const consumerEmail = `logic-consumer-${suffix}@optipower.test`;
  const providerEmail = `logic-provider-${suffix}@optipower.test`;
  let consumerOrgId;
  let providerOrgId;

  try {
    const provReg = await request(app).post('/api/v1/auth/register').send({
      fullName: 'Provider Owner',
      email: providerEmail,
      password: 'StrongPassword123!',
      organizationName: `Logic Provider ${suffix}`,
      organizationKind: 'PROVIDER',
    });
    assert.equal(provReg.status, 201);
    providerOrgId = provReg.body.data.organization.id;

    const providerAgent = request.agent(app);
    const provLogin = await providerAgent.post('/api/v1/auth/login').send({ email: providerEmail, password: 'StrongPassword123!' });
    const provCsrf = extractCookie(provLogin, 'op_csrf');

    await providerAgent.patch('/api/v1/providers/service-areas').set('X-CSRF-Token', provCsrf).send({ cities: ['Beirut'] });
    await providerAgent.patch('/api/v1/providers/supply-assets').set('X-CSRF-Token', provCsrf).send({
      assets: [{ name: 'Utility Grid', assetType: 'GRID_CONNECTION', capacityAmps: 1000, phase: 'THREE_PHASE', voltageV: 400 }],
    });
    const provDash = await providerAgent.get('/api/v1/providers/dashboard');
    const planId = provDash.body.data.tariffPlans[0].id;

    const consReg = await request(app).post('/api/v1/auth/register').send({
      fullName: 'Consumer Owner',
      email: consumerEmail,
      password: 'StrongPassword123!',
      organizationName: `Logic Consumer ${suffix}`,
    });
    assert.equal(consReg.status, 201);
    consumerOrgId = consReg.body.data.organization.id;

    const consAgent = request.agent(app);
    const consLogin = await consAgent.post('/api/v1/auth/login').send({ email: consumerEmail, password: 'StrongPassword123!' });
    const consCsrf = extractCookie(consLogin, 'op_csrf');

    const facRes = await consAgent.post('/api/v1/facilities').set('X-CSRF-Token', consCsrf).send({
      name: 'Logic Test Facility',
      address: '100 Hamra St',
      cityName: 'Beirut',
      facilityType: 'COMMERCIAL',
      buildingAreaSqm: 1500,
      operatingSchedule: '24/7',
      energyTariff: '$0.56/kWh',
      gridConnection: '3-Phase 400V / approx. 100 kW',
      timeZone: 'Asia/Beirut',
      providerId: providerOrgId,
      providerTariffPlanId: planId,
    });
    assert.equal(facRes.status, 201);
    const facilityId = facRes.body.data.facility.id;

    const gasGenRes = await consAgent.post('/api/v1/assets').set('X-CSRF-Token', consCsrf).send({
      facilityId,
      name: 'Backup Gas Generator',
      assetType: 'NATURAL_GAS_GENERATOR',
      status: 'WARNING',
      capacityKw: 120,
      metadata: { fuelCapacityLitres: 100, fuelLevelLitres: 10, fuelRateLitresPerHour: 20 },
    });
    assert.equal(gasGenRes.status, 201, JSON.stringify(gasGenRes.body));

    const refillRes = await consAgent.patch(`/api/v1/assets/${gasGenRes.body.data.asset.id}`).set('X-CSRF-Token', consCsrf).send({
      facilityId,
      name: 'Backup Gas Generator',
      assetType: 'NATURAL_GAS_GENERATOR',
      status: 'ONLINE',
      capacityKw: 120,
      metadata: { fuelCapacityLitres: 100, fuelLevelLitres: 100, fuelRateLitresPerHour: 20 },
    });
    assert.equal(refillRes.status, 200, JSON.stringify(refillRes.body));
    assert.equal(refillRes.body.data.asset.status, 'ONLINE');
    assert.equal(refillRes.body.data.asset.metadata.fuelLevelLitres, 100);

    const loadRes = await consAgent.post('/api/v1/assets').set('X-CSRF-Token', consCsrf).send({
      facilityId,
      name: 'Chiller Load',
      assetType: 'EQUIPMENT_LOAD',
      capacityKw: 40,
    });
    assert.equal(loadRes.status, 201, JSON.stringify(loadRes.body));

    // While PENDING, consumer can optimize its own assets
    const optPending = await consAgent.get('/api/v1/optimization');
    assert.equal(optPending.status, 200);
    assert.equal(optPending.body.data.facilities[0].canOptimize, true);

    // Approve provider connection -> consumer GET /optimization must report canOptimize: false
    const approveRes = await providerAgent.patch(`/api/v1/providers/connections/${facilityId}`).set('X-CSRF-Token', provCsrf).send({ status: 'APPROVED' });
    assert.equal(approveRes.status, 200, JSON.stringify(approveRes.body));

    const optApproved = await consAgent.get('/api/v1/optimization');
    assert.equal(optApproved.status, 200);
    assert.equal(optApproved.body.data.facilities[0].canOptimize, false);
  } finally {
    await prisma.organization.deleteMany({ where: { id: { in: [consumerOrgId, providerOrgId].filter(Boolean) } } });
    await prisma.user.deleteMany({ where: { email: { in: [consumerEmail, providerEmail] } } });
  }
});

after(async () => {
  await prisma.$disconnect();
});
