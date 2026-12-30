import { prisma } from '../lib/prisma.js';
import { logger } from '../lib/logger.js';
import { createAlertOnce, createPowerOutageAlert, resolveModelledAlerts } from './alertService.js';
import { activeGenerators, buildFacilityLiveEstimate, fuelLevelLitres, modelledBatteries, totalCapacityKw } from './facilityEstimateService.js';
import { loadProviderShares } from './providerAllocation.js';

const LOW_BATTERY_PCT = 20;
const RECOVERED_BATTERY_PCT = 30;

function rounded(value, places = 3) {
  const factor = 10 ** places;
  return Math.round(Number(value || 0) * factor) / factor;
}

function estimateCurrentAmps(powerKw, gridConnection) {
  const voltage = Number(String(gridConnection || '').match(/([\d.]+)\s*V\b/i)?.[1] || 400);
  const threePhase = !/single[- ]phase/i.test(String(gridConnection || ''));
  const phaseFactor = threePhase ? Math.sqrt(3) : 1;
  return voltage > 0 ? rounded((powerKw * 1000) / (voltage * phaseFactor * 0.9), 1) : null;
}

// The saved row for one 10-minute sample of the modelled supply.
export function modelledMeasurement(facility, current, bucket) {
  const unservedKw = Math.max(0, current.unservedKw);
  const servedKw = Math.max(0, current.demandKw - unservedKw);
  return {
    // One possible ID per facility and bucket, so a second worker cannot add a duplicate.
    id: `modelled-${facility.id}-${bucket.getTime()}`,
    organizationId: facility.organizationId,
    facilityId: facility.id,
    dataSource: 'MODELLED',
    recordedAt: bucket,
    consumptionKwh: rounded(servedKw / 6),
    powerDemandKw: rounded(servedKw),
    solarUsedKw: rounded(current.solarKw),
    batteryDischargeKw: rounded(Math.max(0, current.batteryKw) + Math.max(0, current.providerBatteryKw)),
    unservedKw: rounded(unservedKw),
    sourceBreakdownComplete: true,
    currentA: estimateCurrentAmps(servedKw, facility.gridConnection),
    renewableKw: rounded(current.solarGenerationKw),
    generatorKw: rounded(current.generatorKw + current.providerGeneratorKw),
    gridImportKw: rounded(current.providerGridImportKw + current.gridImportKw),
    providerSupplyKw: rounded(current.providerSupplyKw),
    purchasedKw: rounded(current.purchasedKw),
    batterySocPct: current.batterySocPct ?? current.providerBatterySocPct,
  };
}

// Fuel left after a 10-minute step, for each active generator that tracks fuel.
function fuelAfterStep(assets, generatedKw) {
  const generators = activeGenerators(assets);
  const load = generatedKw / (totalCapacityKw(generators) || Infinity);
  return new Map(generators.flatMap((asset) => {
    const details = asset.metadata?.fuelRateLitresPerHour == null ? asset : asset.metadata;
    const usedLitres = Number(details.fuelRateLitresPerHour || 0) * load / 6;
    if (fuelLevelLitres(asset) == null || !(usedLitres > 0)) return [];
    const litres = Math.max(0, Number(fuelLevelLitres(asset)) - usedLitres);
    const capacity = Number(asset.fuelCapacityLitres ?? asset.metadata?.fuelCapacityLitres);
    return [[asset, { litres, low: capacity > 0 && litres / capacity <= 0.2 }]];
  }));
}

async function applyProviderUsage(providerId, { batteryKwh, generatorKw }) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const provider = await prisma.organization.findUnique({ where: { id: providerId }, select: { supplyAssets: true, updatedAt: true } });
    if (!Array.isArray(provider?.supplyAssets)) return;
    const supplyAssets = provider.supplyAssets.map((asset) => ({ ...asset, status: asset.status || 'ONLINE' }));
    for (const battery of modelledBatteries(supplyAssets)) battery.pooled = true;
    const batteries = supplyAssets.filter((asset) => asset.pooled);
    const capacityKwh = batteries.reduce((sum, asset) => sum + Number(asset.metadata.energyCapacityKwh), 0);
    const storedKwh = batteries.reduce((sum, asset) => sum + Number(asset.metadata.energyCapacityKwh) * Number(asset.batteryChargePct || 0) / 100, 0);
    for (const battery of batteries) {
      delete battery.pooled;
      battery.batteryChargePct = Math.min(100, Math.max(0, (storedKwh + batteryKwh) / capacityKwh * 100));
    }
    for (const [asset, fuel] of fuelAfterStep(supplyAssets, generatorKw)) {
      asset.fuelLevelLitres = fuel.litres;
      if (fuel.low) asset.status = 'WARNING';
    }
    const saved = await prisma.organization.updateMany({ where: { id: providerId, updatedAt: provider.updatedAt }, data: { supplyAssets } });
    if (saved.count) return;
  }
  logger.warn({ providerId }, 'Provider source levels changed during sampling and were not updated');
}

async function syncAlerts(facility, sample, batteries, fuel, app) {
  const target = { organizationId: facility.organizationId, facilityId: facility.id, app };
  if (sample.unservedKw > 0.5) {
    await createPowerOutageAlert({ ...target, ...sample, timeZone: facility.timeZone });
  } else {
    await resolveModelledAlerts({ ...target, category: 'POWER_OUTAGE' });
  }
  if (batteries.length && sample.batterySocPct < LOW_BATTERY_PCT) {
    await createAlertOnce({
      ...target,
      category: 'BATTERY_LOW_CHARGE',
      title: 'Battery low charge warning',
      message: `Modelled battery charge is ${sample.batterySocPct.toFixed(1)}%. Check the battery, solar production and charging connections.`,
      metadata: { batterySocPct: sample.batterySocPct, modeled: true },
    });
  } else if (batteries.length && sample.batterySocPct >= RECOVERED_BATTERY_PCT) {
    await resolveModelledAlerts({ ...target, category: 'BATTERY_LOW_CHARGE' });
  }
  for (const generator of activeGenerators(facility.energyAssets)) {
    const level = fuel.get(generator);
    if (level?.low) {
      await createAlertOnce({
        ...target,
        assetId: generator.id,
        category: 'GENERATOR_PROBLEM',
        title: `${generator.name} is low on fuel`,
        message: `${generator.name} has about ${level.litres.toFixed(0)} L left, 20% or less of its tank. Verify the tank and refill it.`,
        metadata: { fuelLevelLitres: level.litres, modeled: true },
      });
    } else if (Number(fuelLevelLitres(generator)) > Number(generator.metadata?.fuelCapacityLitres) * 0.2) {
      await resolveModelledAlerts({ ...target, assetId: generator.id, category: 'GENERATOR_PROBLEM' });
    }
  }
}

export async function runFacilityMeterSimulation({ now = new Date(), app = null, facilityIds = null } = {}) {
  const bucket = new Date(now);
  bucket.setUTCMinutes(Math.floor(bucket.getUTCMinutes() / 10) * 10, 0, 0);
  // A facility that reports real readings is measured, not modelled.
  const facilities = await prisma.facility.findMany({
    where: {
      ...(facilityIds ? { id: { in: facilityIds } } : {}),
      measurements: {
        none: {
          OR: [
            { dataSource: 'MODELLED', recordedAt: { gte: bucket } },
            {
              dataSource: { in: ['SENSOR', 'EXTERNAL_API'] },
              recordedAt: { gte: new Date(now.getTime() - 3600_000) },
              OR: [{ assetId: null }, { asset: { assetType: { in: ['ENERGY_METER', 'MAIN_DISTRIBUTION'] } } }],
            },
          ],
        },
      },
    },
    include: {
      energyAssets: { orderBy: { createdAt: 'asc' } },
      provider: { select: { name: true, supplyAssets: true } },
      providerTariffPlan: true,
    },
  });
  if (!facilities.length) return { bucket, facilities: 0, created: 0 };

  const shares = await loadProviderShares([...new Set(facilities.map((facility) => facility.providerId))]);
  const providerUsage = new Map();
  let created = 0;
  for (const facility of facilities) {
    try {
      const assets = facility.energyAssets;
      const { current } = await buildFacilityLiveEstimate({ ...facility, providerShare: shares.get(facility.id) }, assets);
      if (current.demandKw == null) continue;
      const unservedKw = Math.max(0, current.unservedKw);
      const batteries = current.batterySocPct == null ? [] : modelledBatteries(assets);
      const fuel = fuelAfterStep(assets, current.generatorKw);
      try {
        await prisma.$transaction([
          prisma.energyMeasurement.create({
            data: modelledMeasurement(facility, current, bucket),
          }),
          // An edit made since the assets were read wins over the modelled value.
          ...batteries.map((asset) => prisma.energyAsset.updateMany({
            where: { id: asset.id, updatedAt: asset.updatedAt },
            data: { batteryChargePct: current.batterySocPct },
          })),
          ...[...fuel].map(([asset, { litres, low }]) => prisma.energyAsset.updateMany({
            where: { id: asset.id, updatedAt: asset.updatedAt },
            data: { metadata: { ...asset.metadata, fuelLevelLitres: litres }, ...(low ? { status: 'WARNING' } : {}) },
          })),
        ]);
      } catch (error) {
        if (error.code === 'P2002') continue;
        throw error;
      }
      created += 1;
      if (current.providerAvailable) {
        const usage = providerUsage.get(facility.providerId) ?? { batteryKwh: 0, generatorKw: 0 };
        usage.batteryKwh += current.providerBatteryDeltaKwh;
        usage.generatorKw += current.providerGeneratorKw;
        providerUsage.set(facility.providerId, usage);
      }
      await syncAlerts(facility, { demandKw: current.demandKw, unservedKw, recordedAt: bucket, batterySocPct: current.batterySocPct }, batteries, fuel, app);
    } catch (error) {
      logger.error({ err: error, facilityId: facility.id }, 'Modelled meter sample failed');
    }
  }
  for (const [providerId, usage] of providerUsage) await applyProviderUsage(providerId, usage);
  return { bucket, facilities: facilities.length, created };
}
