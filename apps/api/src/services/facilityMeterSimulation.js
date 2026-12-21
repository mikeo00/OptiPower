import { prisma } from '../lib/prisma.js';
import { buildFacilityLiveEstimate } from './facilityEstimateService.js';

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
  for (const facility of facilities) {
    const latest = await prisma.energyMeasurement.findFirst({
      where: { facilityId: facility.id, dataSource: 'MODELLED' },
      orderBy: { recordedAt: 'desc' },
      select: { recordedAt: true, batterySocPct: true },
    });
    if (latest?.recordedAt && latest.recordedAt >= bucket) continue;

    try {
      const assets = facility.energyAssets.map((asset) => asset.assetType === 'BATTERY_STORAGE' && latest?.batterySocPct != null
        ? { ...asset, batteryChargePct: latest.batterySocPct }
        : asset);
      const estimate = await buildFacilityLiveEstimate(facility, assets);
      if (!estimate.available || estimate.current.demandKw == null) continue;
      const demandKw = Math.max(0, Number(estimate.current.demandKw));
      const servedKw = Math.max(0, demandKw - Number(estimate.current.unservedKw || 0));
      const solarKw = Math.max(0, Number(estimate.current.solarGenerationKw || 0));
      const generatorKw = Math.max(0, Number(estimate.current.generatorKw || 0));
      const gridImportKw = Math.max(0, Number(estimate.current.providerSupplyKw || 0) + Number(estimate.current.gridImportKw || 0));
      await prisma.energyMeasurement.create({
        data: {
          organizationId: facility.organizationId,
          facilityId: facility.id,
          dataSource: 'MODELLED',
          recordedAt: bucket,
          consumptionKwh: rounded(servedKw / 6),
          powerDemandKw: rounded(servedKw),
          currentA: estimateCurrentAmps(servedKw, facility.gridConnection),
          renewableKw: rounded(solarKw),
          generatorKw: rounded(generatorKw),
          gridImportKw: rounded(gridImportKw),
          batterySocPct: estimate.current.batterySocPct == null ? null : rounded(estimate.current.batterySocPct, 1),
          gridExportKw: 0,
          isAnomaly: false,
        },
      });
      created += 1;
    } catch (error) {
      console.error(`Modelled meter sample failed for facility ${facility.id}:`, error.message);
    }
  }
  return { bucket, facilities: facilities.length, created };
}
