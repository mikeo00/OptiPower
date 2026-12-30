import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';

process.env.LOG_LEVEL = 'silent';
const { prisma } = await import('../src/lib/prisma.js');
const { buildFacilityLiveEstimate } = await import('../src/services/facilityEstimateService.js');
const { runFacilityMeterSimulation } = await import('../src/services/facilityMeterSimulation.js');
const { providerShares } = await import('../src/services/providerAllocation.js');
const { energyBuckets, latestReadings } = await import('../src/services/energyRollup.js');
const { hourlyRate, tariffRate } = await import('../src/services/tariffs.js');
const { nextReportRunAt } = await import('../src/services/reportSchedule.js');
const { deleteOldSamples } = await import('../src/services/jobs.js');
const { executeOptimizationRun } = await import('../src/services/optimizationEngine.js');
const { toCsv } = await import('../src/services/reportService.js');

// Each location gets its own weather, because forecasts are cached by location.
const realFetch = globalThis.fetch;
const skies = new Map();
let weatherDown = false;
globalThis.fetch = async (url) => {
  if (weatherDown) throw new Error('weather service is down');
  const { searchParams } = new URL(url);
  const radiation = skies.get(searchParams.get('latitude')) ?? 0;
  const point = { temperature_2m: 20, relative_humidity_2m: 50, cloud_cover: 0, shortwave_radiation: radiation, is_day: radiation ? 1 : 0, weather_code: 0 };
  const start = new Date();
  start.setUTCHours(0, 0, 0, 0);
  const time = Array.from({ length: 48 }, (_, hour) => new Date(+start + hour * 3600_000).toISOString().slice(0, 16));
  return Response.json({
    timezone: 'UTC', utc_offset_seconds: 0,
    current: { time: new Date().toISOString().slice(0, 16), ...point },
    hourly: { time, ...Object.fromEntries(Object.entries(point).map(([key, value]) => [key, time.map(() => value)])) },
  });
};
let nextLatitude = 1;
function location(radiation) {
  const latitude = nextLatitude;
  nextLatitude += 1;
  skies.set(String(latitude), radiation);
  return { latitude, longitude: 1, timeZone: 'UTC' };
}
const DAY = 1000;
const NIGHT = 0;

const solar = (capacityKw) => ({ assetType: 'SOLAR_PANELS', capacityKw, status: 'ONLINE' });
const battery = (capacityKw, energyCapacityKwh, batteryChargePct) => ({ assetType: 'BATTERY_STORAGE', capacityKw, batteryChargePct, status: 'ONLINE', metadata: { energyCapacityKwh } });
const generator = (capacityKw, extra = {}) => ({ assetType: 'DIESEL_GENERATOR', capacityKw, status: 'ONLINE', ...extra });
const grid = (capacityKw) => ({ assetType: 'GRID_CONNECTION', capacityKw, status: 'ONLINE' });
const load = (capacityKw, status = 'ONLINE') => ({ assetType: 'EQUIPMENT_LOAD', capacityKw, status, metadata: { dailyOperatingHours: 24 } });
const facility = (radiation, extra = {}) => ({ facilityType: 'HOSPITAL', operatingSchedule: '24/7', gridConnection: 'Building demand not configured', providerConnectionStatus: 'NONE', ...location(radiation), ...extra });
const connected = (radiation, supplyAssets, maxGridCapacityKw, extra = {}) => facility(radiation, {
  providerId: 'provider', providerConnectionStatus: 'APPROVED', provider: { name: 'P', supplyAssets }, providerTariffPlan: { maxGridCapacityKw }, ...extra,
});
const estimate = async (site, assets) => (await buildFacilityLiveEstimate(site, assets)).current;
const near = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < 0.001, `${message ?? ''} expected ${expected}, got ${actual}`);
const assertBalanced = (current) => near(
  current.solarKw + Math.max(0, current.batteryKw) + Math.max(0, current.providerBatteryKw) + current.generatorKw + current.providerGeneratorKw + current.providerGridImportKw + current.gridImportKw + current.unservedKw,
  current.demandKw, 'supply and unserved load must add up to demand;');

test('private assets only: solar serves the load first and its surplus charges the battery', async () => {
  const day = await estimate(facility(DAY), [load(50), solar(500), battery(100, 1000, 50)]);
  assertBalanced(day);
  near(day.solarKw, day.demandKw);
  assert.equal(day.batteryKw, -100, 'charging is limited by the battery power');
  near(day.batterySocPct, 50 + 100 / 6 * 0.9 / 1000 * 100);
  assert.equal(day.purchasedKw, 0);

  const night = await estimate(facility(NIGHT), [load(50), solar(500), battery(100, 1000, 50), generator(200)]);
  assertBalanced(night);
  assert.equal(night.solarGenerationKw, 0);
  near(night.batteryKw, night.demandKw);
  assert.ok(night.batterySocPct < 50);
  assert.equal(night.generatorKw, 0, 'the battery is used before the generator');
});

test('private assets only: the generator covers what the battery cannot, then demand is unserved', async () => {
  const backed = await estimate(facility(NIGHT), [load(50), battery(100, 1000, 0), generator(200)]);
  near(backed.generatorKw, backed.demandKw);
  const empty = await estimate(facility(NIGHT), [load(50), generator(200, { metadata: { fuelLevelLitres: 0 } })]);
  near(empty.unservedKw, empty.demandKw);
});

test('no provider and no assets: demand is unserved; a pending or rejected provider supplies nothing', async () => {
  const zones = { patientRooms: 20 };
  for (const providerConnectionStatus of ['NONE', 'PENDING', 'REJECTED']) {
    const current = await estimate(connected(DAY, [grid(500), solar(500)], 100, { providerConnectionStatus, zones, estimatedBaseLoadKw: 40 }), []);
    assert.ok(current.demandKw > 0);
    near(current.unservedKw, current.demandKw);
    assert.equal(current.providerSupplyKw, 0);
  }
});

test('approved provider: the plan limits everything it supplies, including solar and battery', async () => {
  const day = await estimate(connected(DAY, [solar(500), battery(500, 5000, 100), grid(500)], 20), [load(100)]);
  assertBalanced(day);
  near(day.providerSupplyKw, 20);
  near(day.purchasedKw, 20);
  near(day.solarGenerationKw, 20, 'provider solar that was not delivered is not this facility\'s generation;');
  near(day.unservedKw, day.demandKw - 20);

  const night = await estimate(connected(NIGHT, [battery(500, 5000, 100), generator(100), grid(500)], 20), [load(100)]);
  near(night.providerSupplyKw, 20);
});

test('provider and private assets together: private energy is used before anything is bought', async () => {
  const current = await estimate(connected(NIGHT, [grid(500)], 200), [load(100), battery(30, 1000, 80), generator(20)]);
  assertBalanced(current);
  near(current.batteryKw, 30);
  near(current.generatorKw, 20);
  near(current.providerGridImportKw, current.demandKw - 50);
  near(current.purchasedKw, current.demandKw - 50);
  assert.equal(current.unservedKw, 0);
});

test('surplus provider solar charges the private battery within the plan limit', async () => {
  const current = await estimate(connected(DAY, [solar(500)], 130), [load(10), battery(100, 1000, 50)]);
  assertBalanced(current);
  near(current.providerSupplyKw, Math.min(130, current.demandKw + 100));
  near(-current.batteryKw, current.providerSupplyKw - current.demandKw);
});

test('one provider\'s sources are divided between its customers, never handed to each in full', async () => {
  const customers = [1, 3].map((plan, id) => ({ id, providerId: 'p', providerTariffPlan: { maxGridCapacityKw: plan * 100 } }));
  const shares = providerShares(customers);
  assert.deepEqual([...shares.values()], [0.25, 0.75]);
  const supplied = await Promise.all(customers.map(({ id }) => estimate(connected(NIGHT, [generator(80)], 1000, { providerShare: shares.get(id) }), [load(1000)])));
  near(supplied[0].providerSupplyKw + supplied[1].providerSupplyKw, 80);
  assert.deepEqual([...providerShares([{ id: 1, providerId: 'p' }, { id: 2, providerId: 'p' }]).values()], [0.5, 0.5]);
});

test('switching every load off means zero demand, and a demand estimate is not a supply limit', async () => {
  const off = await estimate(facility(DAY, { zones: { patientRooms: 20 } }), [load(50, 'STANDBY'), load(20, 'OFFLINE')]);
  assert.equal(off.demandKw, 0);
  const text = 'Estimated building demand 96.2 A / three-phase / 400 V / approx. 60.0 kW';
  const current = await estimate(connected(NIGHT, [grid(500)], 400, { gridConnection: text }), [load(200)]);
  assert.ok(current.demandKw > 60);
  assert.equal(current.unservedKw, 0);
});

test('tariffs: the price is not confused with a plan number, and an unapproved plan sets no price', () => {
  assert.equal(tariffRate('Plan 2 ($0.15/kWh)'), 0.15);
  assert.equal(tariffRate('Plan 2 - $0.20'), 0.2);
  assert.equal(tariffRate('0.14 USD'), 0.14);
  assert.equal(tariffRate('Standard Commercial'), null);
  const plan = { offPeakRate: 0.1, shoulderRate: 0.2, peakRate: 0.3, peakStartHour: 22, peakEndHour: 2 };
  const site = { energyTariff: '$0.5/kWh', providerTariffPlan: plan, timeZone: 'Asia/Dubai' };
  const midnightInDubai = new Date('2026-01-01T20:00:00Z');
  assert.equal(hourlyRate({ ...site, providerConnectionStatus: 'APPROVED' }, midnightInDubai), 0.3);
  assert.equal(hourlyRate({ ...site, providerConnectionStatus: 'PENDING' }, midnightInDubai), 0.5);
});

test('reports: monthly schedules keep to short months and CSV cells cannot run as formulas', () => {
  assert.equal(nextReportRunAt('MONTHLY', new Date('2026-01-31T10:00:00Z')).toISOString(), '2026-02-28T10:00:00.000Z');
  assert.equal(nextReportRunAt('MONTHLY', new Date('2026-03-15T10:00:00Z')).toISOString(), '2026-04-15T10:00:00.000Z');
  assert.equal(toCsv(['a', 'b'], [{ a: '=1+1', b: -5 }]), "a,b\n'=1+1,-5");
});

let consumer;
let provider;
before(async () => {
  [consumer, provider] = await Promise.all(['CONSUMER', 'PROVIDER'].map((kind) => prisma.organization.create({ data: { name: `energy-${kind}-${randomUUID()}`, kind } })));
});

async function createSite(radiation, assets, extra = {}) {
  return prisma.facility.create({
    data: {
      organizationId: consumer.id, name: 'Site', facilityType: 'HOSPITAL', ...location(radiation), ...extra,
      energyAssets: { create: assets.map((asset, index) => ({ organizationId: consumer.id, name: `Asset ${index}`, ...asset })) },
    },
    include: { energyAssets: true },
  });
}
const sample = (site, now = new Date()) => runFacilityMeterSimulation({ now, facilityIds: [site.id] });
const later = (minutes) => new Date(Date.now() + minutes * 60_000);

test('sampler: slow solar charging of a large battery accumulates instead of being rounded away', async () => {
  const site = await createSite(DAY, [solar(10), battery(50, 5000, 50)]);
  await prisma.energyAsset.create({ data: { organizationId: consumer.id, facilityId: site.id, name: 'Load', assetType: 'EQUIPMENT_LOAD', capacityKw: 1, status: 'OFFLINE' } });
  for (let step = 0; step < 6; step += 1) assert.equal((await sample(site, later(step * 10))).created, 1);
  const stored = await prisma.energyAsset.findFirst({ where: { facilityId: site.id, assetType: 'BATTERY_STORAGE' } });
  near(stored.batteryChargePct, 50 + 10 * 0.82 * 0.9 / 5000 * 100, 'one hour of 8.2 kW;');
});

test('sampler: one sample per interval, standby batteries untouched, real meters are not modelled', async () => {
  const site = await createSite(NIGHT, [load(20), { ...battery(50, 100, 90), status: 'STANDBY' }, battery(50, 100, 90)]);
  const results = await Promise.all([sample(site), sample(site)]);
  assert.equal(results[0].created + results[1].created, 1);
  const batteries = await prisma.energyAsset.findMany({ where: { facilityId: site.id, assetType: 'BATTERY_STORAGE' }, orderBy: { status: 'desc' } });
  assert.deepEqual(batteries.map((asset) => [asset.status, asset.batteryChargePct === 90]).sort(), [['ONLINE', false], ['STANDBY', true]]);

  const metered = await createSite(NIGHT, [load(20)]);
  await prisma.energyMeasurement.create({ data: { organizationId: consumer.id, facilityId: metered.id, dataSource: 'SENSOR', consumptionKwh: 1, powerDemandKw: 6 } });
  assert.equal((await sample(metered)).created, 0);
});

test('sampler: an outage raises one alert and closes it when supply returns; fuel use is recorded', async () => {
  const site = await createSite(NIGHT, [load(20)]);
  await sample(site);
  await sample(site, later(10));
  const outages = () => prisma.alert.findMany({ where: { facilityId: site.id, category: 'POWER_OUTAGE' } });
  assert.deepEqual((await outages()).map((alert) => alert.status), ['OPEN']);
  const added = await prisma.energyAsset.create({ data: { organizationId: consumer.id, facilityId: site.id, name: 'Genset', ...generator(100, { metadata: { fuelCapacityLitres: 100, fuelLevelLitres: 20.1, fuelRateLitresPerHour: 60 } }) } });
  await sample(site, later(20));
  assert.deepEqual((await outages()).map((alert) => alert.status), ['RESOLVED']);
  const { metadata, status } = await prisma.energyAsset.findUnique({ where: { id: added.id } });
  assert.ok(metadata.fuelLevelLitres < 20.1);
  assert.equal(status, 'WARNING');
  assert.equal(await prisma.alert.count({ where: { assetId: added.id, category: 'GENERATOR_PROBLEM', status: 'OPEN' } }), 1);
});

test('sampler: customers draw down one shared provider battery', async () => {
  await prisma.organization.update({ where: { id: provider.id }, data: { supplyAssets: [{ name: 'B', ...battery(1000, 1000, 50) }] } });
  const plan = await prisma.providerTariffPlan.create({ data: { organizationId: provider.id, name: 'Plan', maxGridCapacityKw: 100 } });
  const link = { providerId: provider.id, providerTariffPlanId: plan.id, providerConnectionStatus: 'APPROVED' };
  const sites = [await createSite(NIGHT, [load(30)], link), await createSite(NIGHT, [load(30)], link)];
  await runFacilityMeterSimulation({ facilityIds: sites.map((site) => site.id) });
  const rows = await prisma.energyMeasurement.findMany({ where: { facilityId: { in: sites.map((site) => site.id) } } });
  const suppliedKwh = rows.reduce((sum, row) => sum + row.providerSupplyKw / 6, 0);
  assert.ok(suppliedKwh > 0);
  const { supplyAssets } = await prisma.organization.findUnique({ where: { id: provider.id } });
  near(supplyAssets[0].batteryChargePct, 50 - suppliedKwh / 0.9 / 1000 * 100);
});

test('weather outage: a saved forecast is used, and without one no reading is invented', async () => {
  const site = await createSite(DAY, [load(10), solar(100)]);
  await sample(site);
  weatherDown = true;
  const realNow = Date.now;
  Date.now = () => realNow() + 11 * 60_000;
  try {
    const { hourly } = await buildFacilityLiveEstimate(await prisma.facility.findUnique({ where: { id: site.id } }), site.energyAssets);
    assert.ok(hourly.length > 0);
    const unknown = await createSite(DAY, [load(10)]);
    assert.equal((await sample(unknown, later(10))).created, 0);
    assert.equal(await prisma.energyMeasurement.count({ where: { facilityId: unknown.id } }), 0);
  } finally {
    Date.now = realNow;
    weatherDown = false;
  }
});

test('rollup: sources are attributed, unknown sources stay unknown, and meters replace modelled samples', async () => {
  const site = await createSite(NIGHT, []);
  const at = (time) => new Date(`2026-01-01T${time}:00Z`);
  const base = { organizationId: consumer.id, facilityId: site.id };
  const [pump, meter] = await Promise.all(['EQUIPMENT_LOAD', 'ENERGY_METER'].map((assetType) => prisma.energyAsset.create({ data: { ...base, name: assetType, assetType } })));
  await prisma.energyMeasurement.createMany({ data: [
    { ...base, recordedAt: at('00:00'), dataSource: 'SENSOR', consumptionKwh: 10, powerDemandKw: 40, unservedKw: 5, sourceBreakdownComplete: true, solarUsedKw: 10, batteryDischargeKw: 0, generatorKw: 10, gridImportKw: 10 },
    { ...base, recordedAt: at('00:10'), dataSource: 'MODELLED', consumptionKwh: 99, powerDemandKw: 99 },
    { ...base, recordedAt: at('00:20'), dataSource: 'SENSOR', assetId: pump.id, consumptionKwh: 99, powerDemandKw: 99 },
    { ...base, recordedAt: at('00:20'), dataSource: 'SIMULATED', consumptionKwh: 99, powerDemandKw: 99 },
    { ...base, recordedAt: at('01:00'), dataSource: 'SENSOR', assetId: meter.id, consumptionKwh: 12, powerDemandKw: 0, gridImportKw: 12 },
    { ...base, recordedAt: at('02:00'), dataSource: 'MODELLED', consumptionKwh: 5, powerDemandKw: 30, sourceBreakdownComplete: true, solarUsedKw: 0, batteryDischargeKw: 0, generatorKw: 30, providerSupplyKw: 30, purchasedKw: 30 },
  ] });
  const rows = await energyBuckets({ facilityIds: [site.id], since: at('00:00'), until: at('03:00') });
  assert.deepEqual(rows.map((row) => row.kwh), [10, 12, 5]);
  const [first, unknown, provided] = rows;
  assert.deepEqual([first.solarKwh, first.generatorKwh, first.gridKwh, first.unattributedKwh, first.purchasedKwh, first.peakKw], [2.5, 2.5, 2.5, 2.5, 2.5, 45]);
  assert.deepEqual([unknown.gridKwh, unknown.unattributedKwh, unknown.sourcesComplete], [0, 12, false]);
  assert.deepEqual([provided.gridKwh, provided.generatorKwh, provided.purchasedKwh, provided.providerKwh], [0, 5, 5, 5], 'provider generator energy is bought even though none came from a grid');
  assert.equal(provided.start.toISOString(), '2026-01-01T02:00:00.000Z');
  assert.deepEqual((await latestReadings([site.id])).map((row) => row.consumptionKwh), [5]);
  assert.equal((await energyBuckets({ facilityIds: [site.id], since: at('00:00'), until: at('03:00'), assetId: pump.id }))[0].kwh, 99);
});

test('retention: old modelled samples are deleted, old meter readings are kept', async () => {
  const site = await createSite(NIGHT, []);
  const daysAgo = (days) => new Date(Date.now() - days * 86400_000);
  const row = (dataSource, days) => ({ organizationId: consumer.id, facilityId: site.id, dataSource, recordedAt: daysAgo(days), consumptionKwh: 1, powerDemandKw: 1 });
  await prisma.energyMeasurement.createMany({ data: [row('MODELLED', 500), row('SENSOR', 500), row('MODELLED', 300)] });
  await deleteOldSamples();
  const kept = await prisma.energyMeasurement.findMany({ where: { facilityId: site.id }, orderBy: { recordedAt: 'asc' } });
  assert.deepEqual(kept.map((item) => item.dataSource), ['SENSOR', 'MODELLED']);
});

test('optimizer: a provider scenario counts the customer\'s own assets', async () => {
  await prisma.organization.update({ where: { id: provider.id }, data: { supplyAssets: [{ name: 'Feeder', ...grid(1000) }] } });
  const plan = await prisma.providerTariffPlan.create({ data: { organizationId: provider.id, name: 'Small plan', maxGridCapacityKw: 30 } });
  const run = async (assets) => {
    const site = await createSite(NIGHT, assets, { providerId: provider.id, providerTariffPlanId: plan.id, providerConnectionStatus: 'APPROVED' });
    await prisma.energyMeasurement.createMany({ data: Array.from({ length: 24 }, (_, hour) => ({
      organizationId: consumer.id, facilityId: site.id, dataSource: 'MODELLED', recordedAt: new Date(Date.now() - hour * 3600_000), consumptionKwh: 50, powerDemandKw: 50,
    })) });
    const { id } = await prisma.optimizationRun.create({ data: {
      organizationId: provider.id, facilityId: site.id, name: 'Run', objective: 'BALANCED',
      inputs: { optimizerActorKind: 'PROVIDER', allowGenerator: true, minBatterySocPct: 15, maxBatterySocPct: 95, peakStartHour: 16, peakEndHour: 21 },
    } });
    const { status, assumptions, schedule } = await executeOptimizationRun(id);
    assert.equal(status, 'COMPLETED');
    for (const hour of schedule) {
      const providerKw = hour.optimizedGridKw + hour.generatorKw + Math.max(0, -hour.batteryActionKw);
      const ownKw = assets.reduce((sum, asset) => sum + (asset.metadata && !asset.metadata.energyCapacityKwh ? 0 : asset.capacityKw), 0);
      assert.ok(providerKw <= 30 + ownKw + 0.01, `hour ${hour.hour} delivers ${providerKw} kW`);
    }
    await prisma.facility.delete({ where: { id: site.id } });
    return assumptions;
  };
  assert.equal((await run([])).baselineUnservedKwh, 480, 'a 30 kW plan leaves 20 of 50 kW unserved');
  assert.equal((await run([generator(40)])).baselineUnservedKwh, 0, 'the customer generator covers the rest');
  assert.equal((await run([grid(5)])).gridImportLimitKw, 35, 'the plan does not limit the customer\'s own connection');
  assert.equal((await run([{ ...battery(10, 0, null), metadata: {} }])).baselineUnservedKwh, 480, 'an incomplete customer battery is ignored');

  await prisma.organization.update({ where: { id: provider.id }, data: { supplyAssets: [
    { name: 'Feeder', ...grid(1000) }, { name: 'Generator', ...generator(1000) }, { name: 'Battery', ...battery(1000, 5000, 90) },
  ] } });
  const all = await run([]);
  assert.equal(all.baselineUnservedKwh, 480, 'provider grid and generator together stay within the plan');
  assert.equal(all.optimizedUnservedKwh, 480, 'and so does the provider battery');
  assert.equal((await run([generator(40)])).optimizedUnservedKwh, 0, 'the customer generator is never limited by the plan');
});

after(async () => {
  globalThis.fetch = realFetch;
  await prisma.organization.deleteMany({ where: { id: { in: [consumer?.id, provider?.id].filter(Boolean) } } });
  await prisma.$disconnect();
});
