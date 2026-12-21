import { prisma } from '../lib/prisma.js';
import { buildFacilityLiveEstimate } from './facilityEstimateService.js';
import { createPowerOutageAlert } from './alertService.js';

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

export async function runFacilityMeterSimulation() {
  const now = new Date();
  const bucket = new Date(now);
  bucket.setUTCMinutes(Math.floor(bucket.getUTCMinutes() / 10) * 10, 0, 0);
  const facilities = await prisma.facility.findMany({
    include: {
      energyAssets: { where: { status: { notIn: ['OFFLINE', 'FAULT'] } }, orderBy: { createdAt: 'asc' } },
      provider: { select: { name: true, supplyAssets: true } },
      providerTariffPlan: true,
    },
  });

  let created = 0;
  const providerStates = new Map();
  for (const facility of facilities) {
    const latest = await prisma.energyMeasurement.findFirst({
      where: { facilityId: facility.id, dataSource: 'MODELLED' },
      orderBy: { recordedAt: 'desc' },
      select: { recordedAt: true, batterySocPct: true },
    });
    if (latest?.recordedAt && latest.recordedAt >= bucket) continue;

    try {
      const assets = facility.energyAssets.map((asset) => {
        if (asset.assetType !== 'BATTERY_STORAGE' || latest?.batterySocPct == null) return asset;
        const userEditedMoreRecently = asset.updatedAt && latest.recordedAt && asset.updatedAt > latest.recordedAt && asset.batteryChargePct != null;
        return userEditedMoreRecently ? asset : { ...asset, batteryChargePct: latest.batterySocPct };
      });
      if (facility.providerId && facility.provider?.supplyAssets) {
        if (!providerStates.has(facility.providerId)) providerStates.set(facility.providerId, structuredClone(facility.provider.supplyAssets));
        facility.provider.supplyAssets = providerStates.get(facility.providerId);
      }
      const estimate = await buildFacilityLiveEstimate(facility, assets);
      if (!estimate.available || estimate.current.demandKw == null) continue;
      const demandKw = Math.max(0, Number(estimate.current.demandKw));
      const servedKw = Math.max(0, demandKw - Number(estimate.current.unservedKw || 0));
      const solarKw = Math.max(0, Number(estimate.current.solarGenerationKw || 0));
      const solarUsedKw = Math.max(0, Number(estimate.current.solarKw || 0));
      const batteryDischargeKw = Math.max(0, Number(estimate.current.batteryKw || 0)) + Math.max(0, Number(estimate.current.providerBatteryKw || 0));
      const generatorKw = Math.max(0, Number(estimate.current.generatorKw || 0) + Number(estimate.current.providerGeneratorKw || 0));
      const gridImportKw = Math.max(0, Number(estimate.current.providerGridImportKw || 0) + Number(estimate.current.gridImportKw || 0));
      const unservedKw = Math.max(0, Number(estimate.current.unservedKw || 0));
      await prisma.energyMeasurement.create({
        data: {
          organizationId: facility.organizationId,
          facilityId: facility.id,
          dataSource: 'MODELLED',
          recordedAt: bucket,
          consumptionKwh: rounded(servedKw / 6),
          powerDemandKw: rounded(servedKw),
          solarUsedKw: rounded(solarUsedKw),
          batteryDischargeKw: rounded(batteryDischargeKw),
          unservedKw: rounded(unservedKw),
          sourceBreakdownComplete: true,
          currentA: estimateCurrentAmps(servedKw, facility.gridConnection),
          renewableKw: rounded(solarKw),
          generatorKw: rounded(generatorKw),
          gridImportKw: rounded(gridImportKw),
          batterySocPct: (estimate.current.batterySocPct ?? estimate.current.providerBatterySocPct) == null
            ? null
            : rounded(estimate.current.batterySocPct ?? estimate.current.providerBatterySocPct, 1),
          gridExportKw: 0,
          isAnomaly: false,
        },
      });
      if (unservedKw > 0.5) {
        await createPowerOutageAlert({
          organizationId: facility.organizationId,
          facilityId: facility.id,
          demandKw,
          unservedKw,
          recordedAt: bucket,
        });
      }
      for (const asset of assets) {
        if (asset.assetType === 'BATTERY_STORAGE' && estimate.current.batterySocPct != null) {
          await prisma.energyAsset.update({ where: { id: asset.id }, data: { batteryChargePct: estimate.current.batterySocPct } });
        }
        if (!['DIESEL_GENERATOR', 'NATURAL_GAS_GENERATOR'].includes(asset.assetType)) continue;
        const metadata = asset.metadata && typeof asset.metadata === 'object' ? asset.metadata : {};
        if (metadata.fuelLevelLitres == null || Number(metadata.fuelRateLitresPerHour) <= 0) continue;
        const installedGeneratorKw = assets.filter((item) =>
          ['DIESEL_GENERATOR', 'NATURAL_GAS_GENERATOR'].includes(item.assetType) &&
          !['OFFLINE', 'FAULT', 'STANDBY'].includes(item.status) &&
          ((item.metadata?.fuelLevelLitres ?? item.fuelLevelLitres) == null || Number(item.metadata?.fuelLevelLitres ?? item.fuelLevelLitres) > 0)
        )
          .reduce((sum, item) => sum + Math.max(0, Number(item.capacityKw || 0)), 0);
        const usedLitres = Number(metadata.fuelRateLitresPerHour) *
          (installedGeneratorKw > 0 ? Number(estimate.current.generatorKw || 0) / installedGeneratorKw : 0) / 6;
        if (usedLitres <= 0) continue;
        const fuelLevelLitres = Math.max(0, Number(metadata.fuelLevelLitres) - usedLitres);
        const warning = Number(metadata.fuelCapacityLitres) > 0 && fuelLevelLitres / Number(metadata.fuelCapacityLitres) <= 0.2;
        await prisma.energyAsset.update({
          where: { id: asset.id },
          data: {
            metadata: { ...metadata, fuelLevelLitres },
            ...(warning && !['OFFLINE', 'FAULT'].includes(asset.status) ? { status: 'WARNING' } : {}),
          },
        });
      }
      if (facility.providerId && providerStates.has(facility.providerId)) {
        const supplyAssets = providerStates.get(facility.providerId);
        const providerGenerators = supplyAssets.filter((asset) =>
          ['DIESEL_GENERATOR', 'NATURAL_GAS_GENERATOR'].includes(asset.assetType) &&
          !['OFFLINE', 'FAULT', 'STANDBY'].includes(asset.status) &&
          (asset.fuelLevelLitres == null || Number(asset.fuelLevelLitres) > 0)
        );
        const installedProviderGeneratorKw = providerGenerators.reduce((sum, asset) => sum + Math.max(0, Number(asset.capacityKw || 0)), 0);
        const providerGeneratorKw = Number(estimate.current.providerGeneratorKw || 0);
        if (providerGeneratorKw > 0 && installedProviderGeneratorKw > 0) {
          for (const asset of providerGenerators) {
            if (asset.fuelLevelLitres == null || Number(asset.fuelRateLitresPerHour) <= 0) continue;
            const usedLitres = Number(asset.fuelRateLitresPerHour) * providerGeneratorKw / installedProviderGeneratorKw / 6;
            asset.fuelLevelLitres = Math.max(0, Number(asset.fuelLevelLitres) - usedLitres);
            if (Number(asset.fuelCapacityLitres) > 0 && asset.fuelLevelLitres / Number(asset.fuelCapacityLitres) <= 0.2 && !['OFFLINE', 'FAULT'].includes(asset.status)) asset.status = 'WARNING';
          }
        }
      }
      created += 1;
    } catch (error) {
      console.error(`Modelled meter sample failed for facility ${facility.id}:`, error.message);
    }
  }
  for (const [providerId, supplyAssets] of providerStates) {
    await prisma.organization.update({ where: { id: providerId }, data: { supplyAssets } });
  }
  return { bucket, facilities: facilities.length, created };
}
