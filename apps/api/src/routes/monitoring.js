import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, httpError } from '../lib/http.js';
import { prisma } from '../lib/prisma.js';
import { broadcastMeasurement } from '../lib/realtime.js';
import { facilityScope, requireAuth, requireCsrf, requireOrganization, requireRole } from '../middleware/auth.js';
import { detectAnomaly, telemetryProviders } from '../services/telemetryProviders.js';
import { createAlert, createAlertOnce, createPowerOutageAlert } from '../services/alertService.js';
import { env } from '../config/env.js';
import { simulatedAssetsSchema } from './assets.js';
import { energyBuckets, latestReadings } from '../services/energyRollup.js';
import { getFacilityScheduleState } from '../services/facilityEstimateService.js';

export const monitoringRouter = Router();

const recordSchema = z.object({
  facilityId: z.string().min(1),
  assetId: z.string().min(1).nullable().optional(),
  dataSource: z.enum(['SENSOR']).optional().default('SENSOR'),
  consumptionKwh: z.coerce.number().nonnegative().max(1_000_000),
  powerDemandKw: z.coerce.number().nonnegative().max(1_000_000),
  voltageV: z.coerce.number().nonnegative().max(100_000).nullable().optional(),
  currentA: z.coerce.number().nonnegative().max(100_000).nullable().optional(),
  renewableKw: z.coerce.number().nonnegative().max(1_000_000).optional().default(0),
  solarUsedKw: z.coerce.number().nonnegative().max(1_000_000).optional(),
  generatorKw: z.coerce.number().nonnegative().max(1_000_000).optional().default(0),
  batteryDischargeKw: z.coerce.number().nonnegative().max(1_000_000).optional(),
  sourceBreakdownComplete: z.boolean().optional().default(false),
  batterySocPct: z.coerce.number().min(0).max(100).nullable().optional(),
  gridImportKw: z.coerce.number().nonnegative().max(1_000_000).optional().default(0),
  gridExportKw: z.coerce.number().nonnegative().max(1_000_000).optional().default(0),
}).refine((data) => !data.sourceBreakdownComplete || (data.solarUsedKw != null && data.batteryDischargeKw != null), {
  message: 'Complete source data needs solar used and battery discharge values',
  path: ['sourceBreakdownComplete'],
});

const simulateSchema = z.object({
  facilityId: z.string().min(1),
  assetId: z.string().min(1).nullable().optional(),
  spike: z.boolean().optional().default(false),
  recordedAt: z.coerce.date().optional(),
  assets: simulatedAssetsSchema.optional(),
  controls: z.object({
    solarMultiplier: z.coerce.number().min(0).max(2).optional().default(1),
    daylightHours: z.coerce.number().min(6).max(16).optional(),
    lightingEnabled: z.boolean().optional().default(true),
    lightingKw: z.coerce.number().min(0).max(100_000).optional().default(0),
    hvacEnabled: z.boolean().optional().default(true),
    hvacKw: z.coerce.number().min(0).max(100_000).optional().default(0),
    generatorEnabled: z.boolean().optional().default(true),
    intervalMinutes: z.coerce.number().min(5).max(60).optional().default(15),
    batterySocPct: z.coerce.number().min(0).max(100).optional(),
  }).optional().default({}),
});

function getFacilityClock(date, timeZone) {
  let parts;
  try {
    parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timeZone || 'UTC', year: 'numeric', month: 'numeric', day: 'numeric',
      hour: 'numeric', minute: 'numeric', hourCycle: 'h23',
    }).formatToParts(date);
  } catch {
    parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'UTC', year: 'numeric', month: 'numeric', day: 'numeric',
      hour: 'numeric', minute: 'numeric', hourCycle: 'h23',
    }).formatToParts(date);
  }
  const fields = Object.fromEntries(parts.filter((part) => part.type !== 'literal').map((part) => [part.type, Number(part.value)]));
  const dayOfYear = Math.floor((Date.UTC(fields.year, fields.month - 1, fields.day) - Date.UTC(fields.year, 0, 0)) / 86_400_000);
  return { hour: fields.hour, minute: fields.minute, dayOfYear };
}

function groupBy(rows, keyOf) {
  const groups = new Map();
  for (const row of rows) groups.set(keyOf(row), [...(groups.get(keyOf(row)) ?? []), row]);
  return groups;
}

monitoringRouter.use(requireAuth, requireOrganization);

monitoringRouter.post(
  '/measurements',
  requireCsrf,
  requireRole('OWNER', 'MANAGER', 'TECHNICIAN'),
  asyncHandler(async (req, res) => {
    const parsed = recordSchema.safeParse(req.body);
    if (!parsed.success) throw httpError(400, 'INVALID_MEASUREMENT', 'Provide valid measurement values');

    const facility = await prisma.facility.findFirst({
      where: { id: parsed.data.facilityId, organizationId: req.tenant.organizationId },
      select: { id: true, buildingAreaSqm: true },
    });
    if (!facility) throw httpError(404, 'FACILITY_NOT_FOUND', 'Facility not found');

    if (parsed.data.assetId) {
      const asset = await prisma.energyAsset.findFirst({
        where: {
          id: parsed.data.assetId,
          facilityId: facility.id,
          organizationId: req.tenant.organizationId,
        },
        select: { id: true, status: true },
      });
      if (!asset) throw httpError(404, 'ASSET_NOT_FOUND', 'Asset not found in this facility');
      if (asset.status === 'OFFLINE' || asset.status === 'FAULT') {
        throw httpError(
          409,
          'ASSET_DISCONNECTED',
          `Cannot record healthy telemetry while asset is ${asset.status}`
        );
      }
    }

    const provider = telemetryProviders[parsed.data.dataSource] ?? telemetryProviders.SENSOR;
    const normalized = provider.normalize ? provider.normalize(parsed.data) : parsed.data;
    const baselineKw = Math.max(80, Math.round((facility.buildingAreaSqm / 2500) * 140));
    const anomaly = detectAnomaly(normalized, baselineKw);

    const measurement = await prisma.energyMeasurement.create({
      data: {
        organizationId: req.tenant.organizationId,
        facilityId: facility.id,
        assetId: parsed.data.assetId ?? null,
        ...normalized,
        ...anomaly,
      },
      include: {
        facility: { select: { id: true, name: true } },
        asset: { select: { id: true, name: true, status: true } },
      },
    });

    broadcastMeasurement(req.app, req.tenant.organizationId, measurement);
    if (anomaly.isAnomaly) {
      await createAlert({
        organizationId: req.tenant.organizationId,
        facilityId: facility.id,
        assetId: parsed.data.assetId ?? null,
        category: 'UNUSUAL_DEMAND',
        severity: 'CRITICAL',
        title: 'Unusual demand / telemetry anomaly',
        message: anomaly.anomalyReason,
        metadata: { measurementId: measurement.id, powerDemandKw: measurement.powerDemandKw },
        createdById: req.auth.userId,
        app: req.app,
      });
    } else if (typeof measurement.batterySocPct === 'number' && measurement.batterySocPct < 20) {
      await createAlertOnce({
        organizationId: req.tenant.organizationId,
        facilityId: facility.id,
        assetId: parsed.data.assetId ?? null,
        category: 'BATTERY_LOW_CHARGE',
        severity: 'WARNING',
        title: 'Battery low charge warning',
        message: `Battery state of charge dropped to ${measurement.batterySocPct}%`,
        metadata: { measurementId: measurement.id, batterySocPct: measurement.batterySocPct },
        createdById: req.auth.userId,
        app: req.app,
      });
    }
    res.status(201).json({ success: true, data: { measurement } });
  })
);

monitoringRouter.post(
  '/simulate',
  requireCsrf,
  requireRole('OWNER', 'MANAGER', 'TECHNICIAN'),
  asyncHandler(async (req, res) => {
    if (env.NODE_ENV === 'production') throw httpError(404, 'NOT_FOUND', 'Route not found');
    const parsed = simulateSchema.safeParse(req.body);
    if (!parsed.success) throw httpError(400, 'INVALID_SIMULATION', 'Invalid simulation parameters');

    const facility = await prisma.facility.findFirst({
      where: { id: parsed.data.facilityId, organizationId: req.tenant.organizationId },
      select: {
        id: true, buildingAreaSqm: true, timeZone: true, operatingSchedule: true,
        providerConnectionStatus: true,
        provider: { select: { supplyAssets: true } },
      },
    });
    if (!facility) throw httpError(404, 'FACILITY_NOT_FOUND', 'Facility not found');

    if (parsed.data.assetId) {
      const asset = await prisma.energyAsset.findFirst({
        where: { id: parsed.data.assetId, facilityId: facility.id, organizationId: req.tenant.organizationId },
        select: { id: true, status: true },
      });
      if (!asset) throw httpError(404, 'ASSET_NOT_FOUND', 'Asset not found in this facility');
    }

    const inventory = parsed.data.assets?.filter((asset) => ['ONLINE', 'WARNING', 'STANDBY'].includes(asset.status)) ?? await prisma.energyAsset.findMany({
      where: { facilityId: facility.id, organizationId: req.tenant.organizationId, status: { in: ['ONLINE', 'WARNING', 'STANDBY'] } },
      select: { assetType: true, status: true, capacityKw: true, batteryChargePct: true, metadata: true },
    });
    const providerInventory = facility.providerConnectionStatus === 'APPROVED' && Array.isArray(facility.provider?.supplyAssets)
      ? facility.provider.supplyAssets
      : [];
    const availableSupply = [...inventory, ...providerInventory];
    const recordedAt = parsed.data.recordedAt ?? new Date();
    const facilityClock = getFacilityClock(recordedAt, facility.timeZone);
    const facilitySchedule = getFacilityScheduleState(facility.operatingSchedule, recordedAt, facility.timeZone);
    const loads = inventory.filter((asset) => asset.assetType === 'EQUIPMENT_LOAD');
    const estimatedLoadKw = loads.reduce((sum, asset) => {
      const metadata = asset.metadata && typeof asset.metadata === 'object' ? asset.metadata : {};
      const hours = Math.min(24, Math.max(0, Number(metadata.dailyOperatingHours ?? 8)));
      const localHour = facilityClock.hour + facilityClock.minute / 60;
      const activity = 0.35 + 0.65 * Math.max(0, Math.sin((localHour - 6) / 12 * Math.PI));
      return sum + Math.max(0, asset.capacityKw) * activity * (hours / 24);
    }, 0);
    const batteries = availableSupply.filter((asset) => asset.assetType === 'BATTERY_STORAGE' && !['OFFLINE', 'FAULT', 'STANDBY'].includes(asset.status));
    const batteryEnergyKwh = batteries.reduce((sum, asset) => {
      const metadata = asset.metadata && typeof asset.metadata === 'object' ? asset.metadata : {};
      return sum + Math.max(0, Number(metadata.energyCapacityKwh || 0));
    }, 0);
    const batteryCapacityKwh = batteryEnergyKwh;
    const batteryPowerKw = batteries.reduce((sum, asset) => sum + Math.max(0, asset.capacityKw), 0);
    const batteryInitialSocPct = parsed.data.controls.batterySocPct ?? (batteryCapacityKwh > 0
      ? batteries.reduce((sum, asset) => sum + Number(asset.metadata?.energyCapacityKwh || 0) * Number(asset.batteryChargePct || 0), 0) / batteryCapacityKwh
      : null);
    const baselineKw = loads.length ? Math.max(10, estimatedLoadKw * 1.8) : Math.max(80, Math.round((facility.buildingAreaSqm / 2500) * 140));
    const generated = telemetryProviders.SIMULATED.generate({
      facilityAreaSqm: facility.buildingAreaSqm,
      spike: parsed.data.spike,
      minSpikeKw: parsed.data.spike ? Math.ceil(Math.max(50, baselineKw) * 1.55) : 0,
      estimatedLoadKw: facilitySchedule.open ? (loads.length ? estimatedLoadKw : null) : 0,
      supply: availableSupply,
      hour: facilityClock.hour,
      dayOfYear: facilityClock.dayOfYear,
      minute: facilityClock.minute,
      solarMultiplier: parsed.data.controls.solarMultiplier,
      daylightHoursOverride: parsed.data.controls.daylightHours,
      extraLoadKw: (parsed.data.controls.lightingEnabled ? parsed.data.controls.lightingKw : 0) + (parsed.data.controls.hvacEnabled ? parsed.data.controls.hvacKw : 0),
      generatorEnabled: parsed.data.controls.generatorEnabled,
      gridAvailable: availableSupply.some((asset) =>
        asset.assetType === 'GRID_CONNECTION' && !['OFFLINE', 'FAULT', 'STANDBY'].includes(asset.status)),
      batteryEnergyKwh,
      batteryPowerKw,
      batterySocPct: batteryInitialSocPct,
      intervalHours: Number(parsed.data.controls.intervalMinutes ?? 15) / 60,
    });
    const anomaly = detectAnomaly(generated, baselineKw);

    const { unservedKw, ...measurementValues } = generated;
    const servedDemandKw = Math.max(0, Number(generated.powerDemandKw || 0) - Number(unservedKw || 0));
    const measurement = await prisma.energyMeasurement.create({
      data: {
        organization: { connect: { id: req.tenant.organizationId } },
        facility: { connect: { id: facility.id } },
        ...(parsed.data.assetId ? { asset: { connect: { id: parsed.data.assetId } } } : {}),
        recordedAt,
        ...measurementValues,
        powerDemandKw: servedDemandKw,
        currentA: servedDemandKw > 0 ? Math.round((servedDemandKw * 1000) / 400 / 1.732) : 0,
        unservedKw,
        sourceBreakdownComplete: true,
        ...anomaly,
      },
      include: {
        facility: { select: { id: true, name: true } },
        asset: { select: { id: true, name: true, status: true } },
      },
    });

    broadcastMeasurement(req.app, req.tenant.organizationId, measurement);
    // A shortage of test assets says nothing about the real facility.
    if (unservedKw > 0.5 && !parsed.data.assets) {
      await createPowerOutageAlert({
        organizationId: req.tenant.organizationId,
        facilityId: facility.id,
        demandKw: generated.powerDemandKw,
        timeZone: facility.timeZone,
        unservedKw,
        recordedAt,
        createdById: req.auth.userId,
        app: req.app,
      });
    }
    res.status(201).json({ success: true, data: { measurement, unservedKw, requestedDemandKw: generated.powerDemandKw } });
  })
);

monitoringRouter.get(
  '/overview',
  asyncHandler(async (req, res) => {
    const facilityId = req.query.facilityId ? String(req.query.facilityId) : 'all';
    const assetId = req.query.assetId ? String(req.query.assetId) : 'all';
    const range = ['10m', '1h', '24h', '7d'].includes(String(req.query.range))
      ? String(req.query.range)
      : '24h';

    const now = Date.now();
    const msBack = range === '10m' ? 600_000 : range === '1h' ? 3600_000 : range === '7d' ? 7 * 86400_000 : 86400_000;
    const since = new Date(now - msBack);

    const facilities = await prisma.facility.findMany({
      where: facilityScope(req.tenant),
      select: { id: true, name: true, cityName: true, timeZone: true },
      orderBy: { name: 'asc' },
    });
    if (facilityId !== 'all' && !facilities.some((facility) => facility.id === facilityId)) throw httpError(404, 'FACILITY_NOT_FOUND', 'Facility not found');
    const selectedIds = facilities.map((facility) => facility.id).filter((id) => facilityId === 'all' || id === facilityId);
    const assetFilter = assetId !== 'all' ? { assetId } : {};
    const where = { facilityId: { in: selectedIds }, recordedAt: { gte: since }, ...assetFilter };

    const [rows, readings, assets, simulatedExcludedCount, meterCounter, activePowerAlert, anomalies] = await Promise.all([
      energyBuckets({ facilityIds: selectedIds, since, until: new Date(now), bucketMinutes: range === '7d' ? 60 : 10, ...assetFilter }),
      latestReadings(selectedIds, { since, ...assetFilter }),
      prisma.energyAsset.findMany({
        where: { facilityId: { in: selectedIds } },
        include: { facility: { select: { id: true, name: true } } },
        orderBy: { name: 'asc' },
      }),
      prisma.energyMeasurement.count({ where: { ...where, dataSource: 'SIMULATED' } }),
      prisma.energyMeasurement.aggregate({ where: { facilityId: { in: selectedIds }, dataSource: 'MODELLED' }, _sum: { consumptionKwh: true } }),
      prisma.alert.findFirst({
        where: { facilityId: { in: selectedIds }, category: 'POWER_OUTAGE', status: { in: ['OPEN', 'ACKNOWLEDGED'] } },
        orderBy: { createdAt: 'desc' },
        select: { id: true, title: true, status: true, severity: true, createdAt: true },
      }),
      prisma.energyMeasurement.findMany({
        where: { ...where, dataSource: { not: 'SIMULATED' }, isAnomaly: true },
        include: { facility: { select: { id: true, name: true } }, asset: { select: { id: true, name: true, status: true } } },
        orderBy: { recordedAt: 'desc' },
        take: 15,
      }),
    ]);

    // Power adds up across facilities. A missing value stays missing instead of becoming 0.
    const add = (list, field) => list.reduce((sum, row) => row[field] == null ? sum : (sum ?? 0) + Number(row[field]), null);
    const byStart = groupBy(rows, (row) => row.start.toISOString());
    const history = [...byStart].map(([recordedAt, list]) => {
      const servedKw = add(list, 'powerDemandKw');
      const sourcesComplete = list.every((row) => row.sourcesComplete);
      const batteries = list.filter((row) => row.batterySocPct != null);
      return {
        recordedAt,
        powerDemandKw: servedKw,
        servedDemandKw: servedKw,
        requestedDemandKw: servedKw + add(list, 'unservedKw'),
        consumptionKwh: add(list, 'kwh'),
        ...Object.fromEntries(['renewableKw', 'solarUsedKw', 'generatorKw', 'batteryDischargeKw', 'gridImportKw', 'unservedKw', 'gridExportKw'].map((field) => [field, add(list, field)])),
        sourceBreakdownComplete: sourcesComplete,
        sourceUnknownKw: sourcesComplete
          ? Math.max(0, servedKw - add(list, 'solarUsedKw') - add(list, 'batteryDischargeKw') - add(list, 'generatorKw') - add(list, 'gridImportKw'))
          : servedKw,
        batterySocPct: batteries.length ? add(batteries, 'batterySocPct') / batteries.length : null,
        dataSource: list.every((row) => row.meteredCount === 0) ? 'MODELLED' : 'SENSOR',
        isAnomaly: list.some((row) => row.isAnomaly),
      };
    });
    const average = (field) => history.length ? Math.round(add(history, field) / history.length * 10) / 10 : 0;

    const latestServedKw = add(readings, 'powerDemandKw');
    const latestUnservedKw = add(readings, 'unservedKw');
    const latestRequestedKw = readings.length ? latestServedKw + latestUnservedKw : null;
    const readingsWithBattery = readings.filter((reading) => reading.batterySocPct != null);
    const latest = readings.length ? {
      ...readings[0],
      ...Object.fromEntries(['powerDemandKw', 'consumptionKwh', 'renewableKw', 'solarUsedKw', 'generatorKw', 'batteryDischargeKw', 'unservedKw', 'gridImportKw', 'gridExportKw', 'currentA', 'providerSupplyKw', 'purchasedKw'].map((field) => [field, add(readings, field)])),
      batterySocPct: readingsWithBattery.length ? add(readingsWithBattery, 'batterySocPct') / readingsWithBattery.length : null,
      sourceBreakdownComplete: readings.every((reading) => reading.sourceBreakdownComplete),
    } : null;
    const rowsByFacility = groupBy(rows, (row) => row.facilityId);

    res.json({
      success: true,
      data: {
        facilities,
        assets,
        workspaceKind: req.tenant.kind,
        live: {
          latest: latest ? {
            ...latest,
            servedDemandKw: latestServedKw,
            requestedDemandKw: latestRequestedKw,
          } : null,
          powerState: latestUnservedKw > 0.5
            ? latestServedKw <= 0.5 ? 'POWER_UNAVAILABLE' : 'PARTIAL_SUPPLY'
            : latest ? 'SUPPLY_COVERS_DEMAND' : 'NO_SAVED_SAMPLE',
          latestRequestedDemandKw: latestRequestedKw,
          latestServedDemandKw: latestServedKw,
          latestUnservedKw,
          activePowerAlert,
          totalConsumptionKwh: Math.round(add(rows, 'kwh') * 100) / 100,
          avgDemandKw: average('requestedDemandKw'),
          totalRenewableKw: average('renewableKw'),
          totalGridImportKw: average('gridImportKw'),
          totalGeneratorKw: average('generatorKw'),
          hasSimulatedData: simulatedExcludedCount > 0,
          simulatedExcludedCount,
          measurementCount: rows.reduce((sum, row) => sum + row.count, 0),
          meterCounterKwh: Math.round(Number(meterCounter._sum.consumptionKwh || 0) * 1000) / 1000,
        },
        history,
        facilityComparison: facilities.map((facility) => {
          const own = rowsByFacility.get(facility.id) ?? [];
          return { facilityId: facility.id, facilityName: facility.name, consumptionKwh: Math.round(add(own, 'kwh') * 100) / 100, peakKw: Math.max(0, ...own.map((row) => row.peakKw)) };
        }),
        anomalies,
      },
    });
  })
);
