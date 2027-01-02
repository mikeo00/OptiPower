// Creates a clean demo account: npm run demo -w @optipower/api
// Running it again rebuilds only this demo account. No other account is touched.
import { randomBytes } from 'node:crypto';
import { hashPassword } from './lib/passwords.js';
import { prisma } from './lib/prisma.js';
import { createAlert } from './services/alertService.js';
import { issueInvoice } from './services/billing.js';
import { batteryState, dispatchHour, loadPower } from './services/facilityEstimateService.js';
import { modelledMeasurement } from './services/facilityMeterSimulation.js';
import { executeForecastRun } from './services/forecastingEngine.js';
import { executeOptimizationRun } from './services/optimizationEngine.js';
import { loadProviderShares, scaleProviderAssets } from './services/providerAllocation.js';
import { executeReportJob } from './services/reportService.js';

const DOMAIN = 'demo.optipower.local';
const PEOPLE = {
  owner: ['Demo Owner', 'OWNER'],
  manager: ['Demo Manager', 'MANAGER'],
  analyst: ['Demo Analyst', 'ANALYST'],
  technician: ['Demo Technician', 'TECHNICIAN'],
  support: ['Demo Support', 'SUPPORT'],
  provider: ['Demo Provider', 'OWNER'],
};
const DAYS = 30;
const STEP_MS = 600_000;

const load = (name, capacityKw, loadCategory, dailyOperatingHours = 24) => ({ name, assetType: 'EQUIPMENT_LOAD', capacityKw, currentPowerKw: Math.round(capacityKw * 0.6), metadata: { loadCategory, dailyOperatingHours } });
const solar = (panelCount) => ({ name: 'Rooftop solar', assetType: 'SOLAR_PANELS', capacityKw: Math.round(panelCount * 0.55), metadata: { panelCount, panelRatingKw: 0.55, commissionedOn: '2024-04-01', serviceLifeYears: 25 } });
const battery = (capacityKw, energyCapacityKwh) => ({ name: 'Battery storage', assetType: 'BATTERY_STORAGE', capacityKw, batteryChargePct: 60, metadata: { energyCapacityKwh, commissionedOn: '2025-02-01', serviceLifeYears: 10 } });
// A diesel generator uses about 0.27 L per kWh at full load.
const diesel = (capacityKw, fuelCapacityLitres, fuelLevelLitres, status = 'STANDBY') => ({
  name: 'Backup diesel generator', assetType: 'DIESEL_GENERATOR', capacityKw, status,
  metadata: { fuelCapacityLitres, fuelLevelLitres, fuelRateLitresPerHour: Math.round(capacityKw * 0.27), commissionedOn: '2021-06-01', serviceLifeYears: 20 },
});

const SITES = [
  {
    name: 'City Hospital', cityName: 'Beirut', address: 'Hamra, Beirut', latitude: 33.8938, longitude: 35.5018,
    facilityType: 'HOSPITAL', buildingAreaSqm: 8500, operatingSchedule: '24/7', plan: 0,
    assets: [load('Medical equipment', 180, 'GENERAL'), load('Heating and cooling', 220, 'HVAC'), load('Lighting', 60, 'LIGHTING'), solar(1000), battery(100, 400), diesel(500, 1000, 860)],
  },
  {
    name: 'Seaside Hotel', cityName: 'Byblos', address: 'Old Port Road, Byblos', latitude: 34.1230, longitude: 35.6519,
    facilityType: 'HOTEL', buildingAreaSqm: 5200, operatingSchedule: '24/7', plan: 1,
    assets: [load('Rooms and kitchen', 120, 'GENERAL'), load('Air conditioning', 160, 'HVAC'), load('Lighting', 45, 'LIGHTING'), solar(600), battery(60, 240), diesel(250, 500, 410)],
  },
  {
    name: 'Textile Factory', cityName: 'Tripoli', address: 'Industrial Zone, Tripoli', latitude: 34.4367, longitude: 35.8497,
    facilityType: 'FACTORY', buildingAreaSqm: 6800, operatingSchedule: 'Daily 06:00-23:00', energyTariff: '$0.18/kWh',
    assets: [load('Production lines', 260, 'GENERAL', 17), load('Ventilation', 90, 'HVAC', 17), load('Lighting', 40, 'LIGHTING', 17), solar(1100), battery(120, 480), diesel(300, 800, 640),
      { name: 'Utility connection', assetType: 'GRID_CONNECTION', capacityKw: 300 }],
  },
];

// Mild winter weather with some cloudy days. The same day always gets the same weather.
function sampleWeather(date) {
  const hour = (date.getUTCHours() + 2) % 24 + date.getUTCMinutes() / 60;
  const day = Math.floor((date.getTime() + 2 * 3600_000) / 86400_000);
  const clear = 0.45 + 0.55 * Math.abs(Math.sin(day * 1.7));
  const sun = hour > 6.7 && hour < 16.6 ? Math.sin((hour - 6.7) / 9.9 * Math.PI) : 0;
  return { temperature_2m: 12 + 7 * Math.max(0, Math.sin((hour - 7) / 14 * Math.PI)), shortwave_radiation: 620 * sun * clear, is_day: sun > 0 ? 1 : 0 };
}

async function writeHistory(facility, providerShare) {
  const providerAssets = facility.providerId ? scaleProviderAssets(facility.provider.supplyAssets, providerShare) : [];
  const charge = batteryState(facility.energyAssets);
  const providerCharge = batteryState(providerAssets);
  const end = Math.floor(Date.now() / STEP_MS) * STEP_MS;
  const rows = [];
  for (let time = end - DAYS * 86400_000; time < end; time += STEP_MS) {
    const date = new Date(time);
    const weatherPoint = sampleWeather(date);
    const { demandKw } = loadPower(facility, facility.energyAssets, weatherPoint, date);
    // Small steady variation, so the days are not identical.
    const varied = demandKw * (1 + 0.05 * Math.sin(time / 5_400_000) + 0.03 * Math.sin(time / 1_700_000));
    const current = dispatchHour({ demandKw: varied, weatherPoint, assets: facility.energyAssets, providerAssets, battery: charge, providerBattery: providerCharge, hours: 1 / 6, facility });
    rows.push(modelledMeasurement(facility, { demandKw: varied, ...current }, date));
  }
  await prisma.energyMeasurement.createMany({ data: rows });
  await prisma.energyAsset.updateMany({ where: { facilityId: facility.id, assetType: 'BATTERY_STORAGE' }, data: { batteryChargePct: charge.energyKwh / charge.capacityKwh * 100 } });
}

// Sources on the left, the main panel in the middle and loads on the right.
function energyMap(assets) {
  const loads = assets.filter((asset) => asset.assetType === 'EQUIPMENT_LOAD');
  const sources = assets.filter((asset) => asset.assetType !== 'EQUIPMENT_LOAD');
  const column = (list, x) => list.map((asset, index) => ({ id: asset.id, type: 'energyAsset', position: { x, y: 120 + index * 150 }, data: { label: asset.name, assetType: asset.assetType } }));
  const panel = { id: 'diagram-panel', type: 'energyAsset', position: { x: 460, y: 270 }, data: { label: 'Main Distribution', assetType: 'MAIN_DISTRIBUTION', status: 'ONLINE', capacityKw: 630, currentPowerKw: 240, diagramOnly: true } };
  const link = (source, target) => ({ id: `${source}-${target}`, source, target });
  return {
    nodes: [...column(sources, 120), panel, ...column(loads, 800)],
    edges: [...sources.map((asset) => link(asset.id, panel.id)), ...loads.map((asset) => link(panel.id, asset.id))],
  };
}

// The tests pass their own domain and label, so they never touch the demo account people use.
export async function createDemo(password, { domain = DOMAIN, label = 'Demo' } = {}) {
  const names = { consumer: `Cedar Hills Group (${label})`, provider: `Coastal Grid Company (${label})` };
  const emails = Object.keys(PEOPLE).map((name) => `${name}@${domain}`);
  // Both the name and a demo member must match, so an organization of a real user is never removed.
  await prisma.organization.deleteMany({ where: { name: { in: Object.values(names) }, memberships: { some: { user: { email: { in: emails } } } } } });
  const passwordHash = await hashPassword(password);
  const users = {};
  for (const [key, [fullName]] of Object.entries(PEOPLE)) {
    const email = `${key}@${domain}`;
    users[key] = await prisma.user.upsert({ where: { email }, create: { email, fullName, passwordHash }, update: { fullName, passwordHash } });
  }
  await prisma.session.deleteMany({ where: { userId: { in: Object.values(users).map((user) => user.id) } } });

  const provider = await prisma.organization.create({ data: {
    name: names.provider, kind: 'PROVIDER', serviceCities: ['Beirut', 'Byblos', 'Tripoli'],
    memberships: { create: { userId: users.provider.id, role: 'OWNER' } },
    supplyAssets: [
      { id: 'demo-feeder', name: 'Main grid feeder', assetType: 'GRID_CONNECTION', status: 'ONLINE', capacityKw: 1246, capacityAmps: 2000, phase: 'THREE_PHASE', voltageV: 400, serviceLifeYears: 30 },
      { id: 'demo-solar', name: 'Solar field', assetType: 'SOLAR_PANELS', status: 'ONLINE', capacityKw: 220, panelCount: 400, panelRatingKw: 0.55, serviceLifeYears: 25 },
      { id: 'demo-diesel', name: 'Reserve generator', assetType: 'DIESEL_GENERATOR', status: 'STANDBY', capacityKw: 312, capacityAmps: 500, phase: 'THREE_PHASE', voltageV: 400, serviceLifeYears: 25, fuelCapacityLitres: 2000, fuelLevelLitres: 1700, fuelRateLitresPerHour: 84 },
    ],
  } });
  const plans = [];
  for (const [name, amps] of [['Hospital and industry 500 A', 500], ['Business 350 A', 350]]) {
    plans.push(await prisma.providerTariffPlan.create({ data: {
      organizationId: provider.id, name, offPeakRate: 0.12, shoulderRate: 0.18, peakRate: 0.28, peakStartHour: 16, peakEndHour: 21,
      maxGridCapacityAmps: amps, maxGridCapacityKw: Math.round(amps * 400 * Math.sqrt(3) * 0.9 / 1000), isDefault: amps === 350,
    } }));
  }
  const consumer = await prisma.organization.create({ data: {
    name: names.consumer,
    memberships: { create: Object.entries(PEOPLE).filter(([key]) => key !== 'provider').map(([key, [, role]]) => ({ userId: users[key].id, role })) },
  } });

  const facilities = [];
  for (const { plan, assets, ...site } of SITES) {
    facilities.push(await prisma.facility.create({
      data: {
        ...site, organizationId: consumer.id, timeZone: 'Asia/Beirut',
        ...(plan == null ? {} : { providerId: provider.id, providerTariffPlanId: plans[plan].id, providerConnectionStatus: 'APPROVED', providerReviewedAt: new Date(Date.now() - DAYS * 86400_000) }),
        energyAssets: { create: assets.map((asset) => ({ organizationId: consumer.id, ...asset })) },
        assignments: { create: [{ userId: users.manager.id, role: 'MANAGER' }, { userId: users.technician.id, role: 'TECHNICIAN' }] },
      },
      include: { energyAssets: true, provider: true, providerTariffPlan: true },
    }));
  }
  const shares = await loadProviderShares([provider.id]);
  for (const facility of facilities) {
    await writeHistory(facility, shares.get(facility.id));
    await prisma.energyDiagram.create({ data: { organizationId: consumer.id, facilityId: facility.id, ...energyMap(facility.energyAssets) } });
  }

  const [hospital, hotel, factory] = facilities;
  for (const facility of facilities) {
    const run = await prisma.forecastRun.create({ data: { organizationId: consumer.id, facilityId: facility.id, requestedById: users.analyst.id, granularity: 'HOURLY', horizonCount: 24, algorithm: 'SEASONAL_MOVING_AVG', origin: 'BASELINE' } });
    await executeForecastRun(run.id);
  }
  const limits = { peakStartHour: 16, peakEndHour: 21, minBatterySocPct: 15, maxBatterySocPct: 95, allowGenerator: true, generatorCostPerKwh: 0.35 };
  const rates = { offPeakRate: 0.12, shoulderRate: 0.18, peakRate: 0.28 };
  for (const [facility, name, objective, actor] of [
    [factory, 'Balanced day', 'BALANCED', 'ORGANIZATION'],
    [factory, 'Lowest cost', 'MINIMIZE_COST', 'ORGANIZATION'],
    [hospital, 'Hospital evening peak', 'PEAK_SHAVING', 'PROVIDER'],
  ]) {
    const isProvider = actor === 'PROVIDER';
    const run = await prisma.optimizationRun.create({ data: {
      organizationId: isProvider ? provider.id : consumer.id, requestedById: isProvider ? users.provider.id : users.manager.id,
      facilityId: facility.id, name, objective, inputs: { ...limits, ...(isProvider ? {} : rates), optimizerActorKind: actor },
    } });
    await executeOptimizationRun(run.id);
  }
  const report = await prisma.report.create({ data: {
    organizationId: consumer.id, requestedById: users.analyst.id, title: 'Monthly energy review', reportType: 'ENERGY_CONSUMPTION',
    startDate: new Date(Date.now() - DAYS * 86400_000), endDate: new Date(),
  } });
  await executeReportJob(report.id);

  const lastMonth = new Date();
  lastMonth.setUTCDate(0);
  const used = await prisma.energyMeasurement.aggregate({ where: { facilityId: hotel.id }, _sum: { purchasedKw: true } });
  // The saved history covers this month, so last month's bill uses the same daily average.
  const kwhUsed = Math.round(used._sum.purchasedKw / 6 / DAYS * lastMonth.getUTCDate());
  await issueInvoice({
    providerId: provider.id, consumerOrganizationId: consumer.id, facilityId: hotel.id, billingMonth: lastMonth.toISOString().slice(0, 7),
    kwhUsed, amountUsd: Math.round(kwhUsed * 18) / 100, issuedById: users.provider.id,
  });
  await createAlert({
    organizationId: consumer.id, facilityId: factory.id, category: 'EQUIPMENT_FAILURE', severity: 'WARNING', createdById: users.manager.id,
    title: 'Clean the solar panels', message: 'Output has dropped after the dusty week. Clean the panels before Friday.',
  });
  await prisma.supportTicket.create({ data: {
    organizationId: consumer.id, facilityId: factory.id, createdById: users.manager.id, assignedToId: users.technician.id, subject: 'Check the ventilation controls', priority: 'HIGH',
    messages: { create: { organizationId: consumer.id, senderId: users.manager.id, body: 'The fans keep running after closing time. Please check the timer.' } },
  } });
  return { emails, facilities };
}

if (process.argv[1]?.replaceAll('\\', '/').endsWith('/src/demo.js')) {
  const password = process.env.DEMO_PASSWORD || randomBytes(9).toString('base64url');
  if (password.length < 12) throw new Error('DEMO_PASSWORD needs at least 12 characters');
  const { emails } = await createDemo(password);
  console.log(`Demo account ready. Sign in as:\n  ${emails.join('\n  ')}\nPassword: ${process.env.DEMO_PASSWORD ? 'the DEMO_PASSWORD you set' : password}`);
  await prisma.$disconnect();
}
