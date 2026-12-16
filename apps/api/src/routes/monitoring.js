import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, httpError } from '../lib/http.js';
import { prisma } from '../lib/prisma.js';
import { broadcastMeasurement } from '../lib/realtime.js';
import { requireAuth, requireCsrf, requireOrganization, requireRole } from '../middleware/auth.js';
import { detectAnomaly, telemetryProviders } from '../services/telemetryProviders.js';
import { createAlert } from '../services/alertService.js';
import { env } from '../config/env.js';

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
  batterySocPct: z.coerce.number().min(0).max(100).nullable().optional(),
  gridImportKw: z.coerce.number().nonnegative().max(1_000_000).optional().default(0),
  gridExportKw: z.coerce.number().nonnegative().max(1_000_000).optional().default(0),
});

const simulateSchema = z.object({
  facilityId: z.string().min(1),
  assetId: z.string().min(1).nullable().optional(),
  spike: z.boolean().optional().default(false),
});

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
      await createAlert({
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
      select: { id: true, buildingAreaSqm: true },
    });
    if (!facility) throw httpError(404, 'FACILITY_NOT_FOUND', 'Facility not found');

    if (parsed.data.assetId) {
      const asset = await prisma.energyAsset.findFirst({
        where: { id: parsed.data.assetId, facilityId: facility.id, organizationId: req.tenant.organizationId },
        select: { id: true, status: true },
      });
      if (!asset) throw httpError(404, 'ASSET_NOT_FOUND', 'Asset not found in this facility');
    }

    const generated = telemetryProviders.SIMULATED.generate({
      facilityAreaSqm: facility.buildingAreaSqm,
      spike: parsed.data.spike,
    });
    const baselineKw = Math.max(80, Math.round((facility.buildingAreaSqm / 2500) * 140));
    const anomaly = detectAnomaly(generated, baselineKw);

    const measurement = await prisma.energyMeasurement.create({
      data: {
        organizationId: req.tenant.organizationId,
        facilityId: facility.id,
        assetId: parsed.data.assetId ?? null,
        ...generated,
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
      await createAlert({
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

monitoringRouter.get(
  '/overview',
  asyncHandler(async (req, res) => {
    const facilityId = req.query.facilityId ? String(req.query.facilityId) : 'all';
    const assetId = req.query.assetId ? String(req.query.assetId) : 'all';
    const range = ['1h', '24h', '7d'].includes(String(req.query.range))
      ? String(req.query.range)
      : '24h';

    const now = Date.now();
    const msBack = range === '1h' ? 3600_000 : range === '7d' ? 7 * 86400_000 : 86400_000;
    const since = new Date(now - msBack);

    const where = {
      organizationId: req.tenant.organizationId,
      dataSource: { not: 'SIMULATED' },
      recordedAt: { gte: since },
      ...(facilityId !== 'all' ? { facilityId } : {}),
      ...(assetId !== 'all' ? { assetId } : {}),
    };

    const simulatedExcludedCountPromise = prisma.energyMeasurement.count({
      where: { ...where, dataSource: 'SIMULATED' },
    });
    const [measurements, facilities, assets, simulatedExcludedCount] = await Promise.all([
      prisma.energyMeasurement.findMany({
        where,
        orderBy: { recordedAt: 'asc' },
        take: 250,
        include: {
          facility: { select: { id: true, name: true } },
          asset: { select: { id: true, name: true, status: true } },
        },
      }),
      prisma.facility.findMany({
        where: { organizationId: req.tenant.organizationId },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }),
      prisma.energyAsset.findMany({
        where: {
          organizationId: req.tenant.organizationId,
          ...(facilityId !== 'all' ? { facilityId } : {}),
        },
        include: { facility: { select: { id: true, name: true } } },
        orderBy: { name: 'asc' },
      }),
      simulatedExcludedCountPromise,
    ]);

    const latest = measurements.at(-1) ?? null;
    const totalConsumptionKwh =
      Math.round(measurements.reduce((sum, m) => sum + m.consumptionKwh, 0) * 100) / 100;
    const avgDemandKw =
      measurements.length > 0
        ? Math.round(
            (measurements.reduce((sum, m) => sum + m.powerDemandKw, 0) / measurements.length) * 10
          ) / 10
        : 0;
    const totalRenewableKw = measurements.length
      ? measurements.reduce((sum, m) => sum + m.renewableKw, 0) / measurements.length
      : 0;
    const totalGridImportKw = measurements.length
      ? measurements.reduce((sum, m) => sum + m.gridImportKw, 0) / measurements.length
      : 0;

    const byFacility = new Map();
    for (const f of facilities) {
      byFacility.set(f.id, { facilityId: f.id, facilityName: f.name, consumptionKwh: 0, peakKw: 0 });
    }
    for (const m of measurements) {
      const entry = byFacility.get(m.facilityId);
      if (entry) {
        entry.consumptionKwh = Math.round((entry.consumptionKwh + m.consumptionKwh) * 100) / 100;
        entry.peakKw = Math.max(entry.peakKw, m.powerDemandKw);
      }
    }

    const anomalies = measurements.filter((m) => m.isAnomaly).slice(-15).reverse();

    res.json({
      success: true,
      data: {
        facilities,
        assets,
        live: {
          latest,
          totalConsumptionKwh,
          avgDemandKw,
          totalRenewableKw: Math.round(totalRenewableKw * 10) / 10,
          totalGridImportKw: Math.round(totalGridImportKw * 10) / 10,
          hasSimulatedData: false,
          simulatedExcludedCount,
          measurementCount: measurements.length,
        },
        history: measurements.map((m) => ({
          id: m.id,
          label: new Date(m.recordedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          powerDemandKw: m.powerDemandKw,
          consumptionKwh: m.consumptionKwh,
          renewableKw: m.renewableKw,
          gridImportKw: m.gridImportKw,
          gridExportKw: m.gridExportKw,
          batterySocPct: m.batterySocPct,
          dataSource: m.dataSource,
          isAnomaly: m.isAnomaly,
        })),
        facilityComparison: [...byFacility.values()],
        anomalies,
      },
    });
  })
);
