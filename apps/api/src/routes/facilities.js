import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, httpError } from '../lib/http.js';
import { prisma } from '../lib/prisma.js';
import { requireAuth, requireCsrf, requireOrganization, requireRole } from '../middleware/auth.js';
import { computeZoneLoad } from '../services/zoneLoadCalculator.js';
import { measurementSourceKwh } from '../services/sourceAttribution.js';

export const facilitiesRouter = Router();

const facilityBodySchema = z.object({
  name: z.string().trim().min(2).max(120),
  address: z.string().trim().min(2).max(240),
  cityName: z.string().trim().max(120).optional().default(''),
  facilityType: z.enum(['FACTORY', 'HOTEL', 'HOSPITAL', 'COMMERCIAL', 'INDUSTRIAL', 'CIVILIAN']),
  buildingAreaSqm: z.coerce.number().positive().max(10_000_000),
  operatingSchedule: z.string().trim().min(2).max(120),
  energyTariff: z.string().trim().min(2).max(120),
  gridConnection: z.string().trim().min(2).max(120),
  timeZone: z.string().trim().min(2).max(80),
  latitude: z.coerce.number().min(-90).max(90).nullable().optional(),
  longitude: z.coerce.number().min(-180).max(180).nullable().optional(),
  providerId: z.string().min(1).nullable().optional(),
  providerTariffPlanId: z.string().min(1).nullable().optional(),
  zones: z.record(z.string(), z.unknown()).nullable().optional(),
});

const listQuerySchema = z.object({
  search: z.string().trim().optional().default(''),
  type: z.enum(['ALL', 'FACTORY', 'HOTEL', 'HOSPITAL', 'COMMERCIAL', 'INDUSTRIAL', 'CIVILIAN']).optional().default('ALL'),
  sort: z.enum(['name', 'area', 'createdAt']).optional().default('createdAt'),
  order: z.enum(['asc', 'desc']).optional().default('desc'),
});

const assignmentSchema = z.object({
  assignments: z
    .array(
      z.object({
        userId: z.string().min(1),
        role: z.enum(['MANAGER', 'TECHNICIAN']),
      })
    )
    .max(50),
});

function buildFacilityMetrics(facility, latestMeasurement = null, openAlertCount = null) {
  const zoneInfo = computeZoneLoad(facility.facilityType, facility.zones);
  const demand = Number(latestMeasurement?.powerDemandKw);
  const renewablePct = latestMeasurement?.sourceBreakdownComplete && demand > 0
    ? Math.round(Math.min(100, Number(latestMeasurement.solarUsedKw || 0) / demand * 100))
    : null;
  return {
    currentConsumptionKw: latestMeasurement ? Math.round(demand * 10) / 10 : null,
    dailyKwh: null,
    monthlyCostUsd: null,
    renewablePct,
    efficiencyScore: null,
    activeAlerts: openAlertCount ?? 0,
    zoneBreakdown: zoneInfo.breakdown,
  };
}

function facilityHourlyTariff(facility, date) {
  const plan = facility?.providerConnectionStatus === 'APPROVED' ? facility?.providerTariffPlan : null;
  if (plan && [plan.offPeakRate, plan.shoulderRate, plan.peakRate].every((rate) => Number(rate) > 0)) {
    let hour = date.getUTCHours();
    try {
      hour = Number(new Intl.DateTimeFormat('en', { timeZone: facility.timeZone || 'UTC', hour: '2-digit', hourCycle: 'h23' }).format(date));
    } catch { /* fallback to UTC */ }
    const peak = Number(plan.peakStartHour) <= Number(plan.peakEndHour)
      ? hour >= Number(plan.peakStartHour) && hour <= Number(plan.peakEndHour)
      : hour >= Number(plan.peakStartHour) || hour <= Number(plan.peakEndHour);
    if (peak) return Number(plan.peakRate);
    return hour >= 7 && hour <= 22 ? Number(plan.shoulderRate) : Number(plan.offPeakRate);
  }
  return Number(String(facility?.energyTariff ?? '').match(/\$?\s*(\d+(?:\.\d+)?)/)?.[1]) || 0.56;
}

async function buildFacilityDashboard(facility) {
  const since = new Date(Date.now() - 30 * 86400000);
  const [measurements, forecast, assets, alerts] = await Promise.all([
    prisma.energyMeasurement.findMany({ where: { organizationId: facility.organizationId, facilityId: facility.id, dataSource: { not: 'SIMULATED' }, recordedAt: { gte: since } }, orderBy: { recordedAt: 'asc' } }),
    prisma.forecastRun.findFirst({ where: { organizationId: facility.organizationId, facilityId: facility.id, status: 'COMPLETED', origin: { not: 'SIMULATED' } }, orderBy: { createdAt: 'desc' }, include: { points: { where: { targetAt: { gte: new Date() } }, orderBy: { targetAt: 'asc' }, take: 7 } } }),
    prisma.energyAsset.findMany({ where: { organizationId: facility.organizationId, facilityId: facility.id }, orderBy: { createdAt: 'asc' } }),
    prisma.alert.findMany({ where: { organizationId: facility.organizationId, facilityId: facility.id, status: { not: 'RESOLVED' } }, orderBy: { createdAt: 'desc' }, take: 8 }),
  ]);
  const latest = measurements.at(-1) ?? null;
  const daily = new Map();
  for (const m of measurements) {
    const day = m.recordedAt.toISOString().slice(0, 10);
    const row = daily.get(day) ?? { label: day, consumptionKwh: 0, solarKwh: 0, gridKwh: 0, batteryKwh: 0, generatorKwh: 0, unattributedKwh: 0, costUsd: 0 };
    const kwh = Number(m.consumptionKwh || 0);
    const sources = measurementSourceKwh(m);
    const tariff = facilityHourlyTariff(facility, m.recordedAt);
    row.consumptionKwh += kwh;
    row.solarKwh += sources.solarKwh;
    row.gridKwh += sources.gridKwh;
    row.batteryKwh += sources.batteryKwh;
    row.generatorKwh += sources.generatorKwh;
    row.unattributedKwh += sources.unattributedKwh;
    row.costUsd += kwh * tariff;
    daily.set(day, row);
  }
  const today = new Date().toISOString().slice(0, 10);
  const history = [...daily.values()].slice(-14).map((r) => Object.fromEntries(Object.entries(r).map(([key, value]) => [key, typeof value === 'number' ? Math.round(value * 100) / 100 : value])));
  const metrics = buildFacilityMetrics(facility, latest, alerts.length);
  metrics.dailyKwh = daily.get(today)?.consumptionKwh ?? null;
  metrics.monthlyCostUsd = measurements.length ? Math.round([...daily.values()].reduce((sum, d) => sum + d.costUsd, 0) * 100) / 100 : null;
  const assetMeasurements = measurements.filter((m) => m.assetId);
  const assetsWithReadings = assets.map((asset) => {
    const reading = assetMeasurements.findLast((m) => m.assetId === asset.id);
    return { id: asset.id, name: asset.name, type: asset.assetType, capacity: `${asset.capacityKw} kW`, status: asset.status, outputKw: reading?.powerDemandKw ?? null };
  });
  const efficiencyIndicators = {
    score: null, grade: null,
    euiKwhPerSqm: null,
    powerFactor: null,
    renewableSharePct: metrics.renewablePct,
  };
  return {
    metrics, history,
    forecasts: (forecast?.points ?? []).map((point) => ({ label: point.targetAt.toISOString().slice(0, 10), predictedKwh: point.predictedKwh, lowerBoundKwh: point.lowerBoundKwh, upperBoundKwh: point.upperBoundKwh })),
    assets: assetsWithReadings,
    alerts: alerts.map((alert) => ({ id: alert.id, severity: alert.severity.toLowerCase(), title: alert.title, timestamp: alert.createdAt })),
    efficiencyIndicators,
  };
}

facilitiesRouter.use(requireAuth, requireOrganization);

facilitiesRouter.get(
  '/members',
  asyncHandler(async (req, res) => {
    const memberships = await prisma.membership.findMany({
      where: {
        organizationId: req.tenant.organizationId,
        role: { in: ['OWNER', 'MANAGER', 'TECHNICIAN'] },
      },
      include: {
        user: { select: { id: true, fullName: true, email: true } },
      },
      orderBy: { createdAt: 'asc' },
    });

    res.json({
      success: true,
      data: {
        members: memberships.map((m) => ({
          userId: m.user.id,
          fullName: m.user.fullName,
          email: m.user.email,
          orgRole: m.role,
        })),
      },
    });
  })
);

facilitiesRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const parsed = listQuerySchema.safeParse(req.query);
    if (!parsed.success) throw httpError(400, 'INVALID_QUERY', 'Invalid facility query parameters');
    const { search, type, sort, order } = parsed.data;

    const where = {
      organizationId: req.tenant.organizationId,
      ...(type !== 'ALL' ? { facilityType: type } : {}),
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: 'insensitive' } },
              { address: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const orderBy =
      sort === 'name'
        ? { name: order }
        : sort === 'area'
          ? { buildingAreaSqm: order }
          : { createdAt: order };

    const facilities = await prisma.facility.findMany({
      where,
      orderBy,
      include: {
        measurements: { where: { dataSource: { not: 'SIMULATED' } }, orderBy: { recordedAt: 'desc' }, take: 1 },
        _count: { select: { alerts: { where: { status: { not: 'RESOLVED' } } } } },
        assignments: {
          include: { user: { select: { id: true, fullName: true, email: true } } },
        },
      },
    });

    res.json({
      success: true,
      data: {
        facilities: facilities.map((facility) => ({
          ...facility,
          metrics: buildFacilityMetrics(facility, facility.measurements[0], facility._count.alerts),
        })),
      },
    });
  })
);

facilitiesRouter.post(
  '/',
  requireCsrf,
  requireRole('OWNER', 'MANAGER'),
  asyncHandler(async (req, res) => {
    const org = await prisma.organization.findUnique({
      where: { id: req.tenant.organizationId },
      select: { kind: true },
    });
    if (org?.kind === 'PROVIDER') {
      throw httpError(403, 'PROVIDER_CANNOT_CREATE_FACILITIES', 'Electricity Provider organizations cannot create consumer facilities');
    }

    const parsed = facilityBodySchema.safeParse(req.body);
    if (!parsed.success) {
      throw httpError(400, 'INVALID_FACILITY', 'Provide valid facility details');
    }

    const zoneCalc = computeZoneLoad(parsed.data.facilityType, parsed.data.zones);
    const hasProvider = Boolean(parsed.data.providerId);
    if (hasProvider) {
      const provider = await prisma.organization.findFirst({
        where: { id: parsed.data.providerId, kind: 'PROVIDER' },
        select: { id: true },
      });
      if (!provider) throw httpError(404, 'PROVIDER_NOT_FOUND', 'Electricity provider not found');
      if (parsed.data.providerTariffPlanId) {
        const plan = await prisma.providerTariffPlan.findFirst({
          where: { id: parsed.data.providerTariffPlanId, organizationId: provider.id },
          select: { id: true },
        });
        if (!plan) throw httpError(400, 'INVALID_TARIFF_PLAN', 'Tariff plan does not belong to the selected provider');
      }
    }

    const facility = await prisma.facility.create({
      data: {
        organizationId: req.tenant.organizationId,
        ...parsed.data,
        providerConnectionStatus: hasProvider ? 'PENDING' : 'NONE',
        providerTariffPlanId: hasProvider ? (parsed.data.providerTariffPlanId ?? null) : null,
        estimatedBaseLoadKw: zoneCalc.estimatedBaseLoadKw,
        latitude: parsed.data.latitude ?? null,
        longitude: parsed.data.longitude ?? null,
      },
      include: {
        provider: { select: { id: true, name: true } },
        providerTariffPlan: true,
        assignments: {
          include: { user: { select: { id: true, fullName: true, email: true } } },
        },
      },
    });

    res.status(201).json({
      success: true,
      data: {
        facility: {
          ...facility,
          metrics: buildFacilityMetrics(facility),
        },
      },
    });
  })
);

facilitiesRouter.get(
  '/:facilityId',
  asyncHandler(async (req, res) => {
    const facility = await prisma.facility.findFirst({
      where: {
        id: req.params.facilityId,
        organizationId: req.tenant.organizationId,
      },
      include: {
        provider: { select: { id: true, name: true } },
        providerTariffPlan: true,
        assignments: {
          include: { user: { select: { id: true, fullName: true, email: true } } },
        },
      },
    });
    if (!facility) throw httpError(404, 'FACILITY_NOT_FOUND', 'Facility not found');

    const dashboard = await buildFacilityDashboard(facility);
    res.json({
      success: true,
      data: {
        facility,
        dashboard,
      },
    });
  })
);

facilitiesRouter.patch(
  '/:facilityId',
  requireCsrf,
  requireRole('OWNER', 'MANAGER'),
  asyncHandler(async (req, res) => {
    const parsed = facilityBodySchema.partial().safeParse(req.body);
    if (!parsed.success) {
      throw httpError(400, 'INVALID_FACILITY', 'Provide valid facility update fields');
    }

    const existing = await prisma.facility.findFirst({
      where: { id: req.params.facilityId, organizationId: req.tenant.organizationId },
      select: { id: true, facilityType: true, zones: true, providerId: true, providerTariffPlanId: true },
    });
    if (!existing) throw httpError(404, 'FACILITY_NOT_FOUND', 'Facility not found');

    const nextType = parsed.data.facilityType ?? existing.facilityType;
    const nextZones = parsed.data.zones !== undefined ? parsed.data.zones : existing.zones;
    const zoneCalc = computeZoneLoad(nextType, nextZones);

    const extraData = {};
    if (parsed.data.zones !== undefined || parsed.data.facilityType !== undefined) {
      extraData.estimatedBaseLoadKw = zoneCalc.estimatedBaseLoadKw;
    }
    if (parsed.data.providerId !== undefined || parsed.data.providerTariffPlanId !== undefined) {
      const nextProviderId = parsed.data.providerId !== undefined ? parsed.data.providerId : existing.providerId;
      const nextPlanId = parsed.data.providerTariffPlanId !== undefined ? parsed.data.providerTariffPlanId : existing.providerTariffPlanId;
      if (!nextProviderId) {
        extraData.providerConnectionStatus = 'NONE';
        extraData.providerTariffPlanId = null;
        extraData.providerReviewedAt = null;
      } else {
        const provider = await prisma.organization.findFirst({
          where: { id: nextProviderId, kind: 'PROVIDER' },
          select: { id: true },
        });
        if (!provider) throw httpError(404, 'PROVIDER_NOT_FOUND', 'Electricity provider not found');
        if (nextPlanId) {
          const plan = await prisma.providerTariffPlan.findFirst({
            where: { id: nextPlanId, organizationId: provider.id },
            select: { id: true },
          });
          if (!plan) throw httpError(400, 'INVALID_TARIFF_PLAN', 'Tariff plan does not belong to the selected provider');
        }
        if (nextProviderId !== existing.providerId || nextPlanId !== existing.providerTariffPlanId) {
          extraData.providerConnectionStatus = 'PENDING';
          extraData.providerReviewedAt = null;
        }
      }
    }

    const facility = await prisma.facility.update({
      where: { id: existing.id },
      data: { ...parsed.data, ...extraData },
      include: {
        provider: { select: { id: true, name: true } },
        providerTariffPlan: true,
        assignments: {
          include: { user: { select: { id: true, fullName: true, email: true } } },
        },
      },
    });

    res.json({
      success: true,
      data: {
        facility: {
          ...facility,
          metrics: buildFacilityMetrics(facility),
        },
      },
    });
  })
);

facilitiesRouter.delete(
  '/:facilityId',
  requireCsrf,
  requireRole('OWNER'),
  asyncHandler(async (req, res) => {
    const existing = await prisma.facility.findFirst({
      where: { id: req.params.facilityId, organizationId: req.tenant.organizationId },
      select: { id: true },
    });
    if (!existing) throw httpError(404, 'FACILITY_NOT_FOUND', 'Facility not found');

    await prisma.facility.delete({ where: { id: existing.id } });
    res.json({ success: true, data: { deletedId: existing.id } });
  })
);

facilitiesRouter.put(
  '/:facilityId/assignments',
  requireCsrf,
  requireRole('OWNER', 'MANAGER'),
  asyncHandler(async (req, res) => {
    const parsed = assignmentSchema.safeParse(req.body);
    if (!parsed.success) {
      throw httpError(400, 'INVALID_ASSIGNMENTS', 'Provide valid facility team assignments');
    }

    const facility = await prisma.facility.findFirst({
      where: { id: req.params.facilityId, organizationId: req.tenant.organizationId },
      select: { id: true },
    });
    if (!facility) throw httpError(404, 'FACILITY_NOT_FOUND', 'Facility not found');

    const userIds = parsed.data.assignments.map((a) => a.userId);
    if (userIds.length > 0) {
      const memberships = await prisma.membership.findMany({
        where: { organizationId: req.tenant.organizationId, userId: { in: userIds } },
        select: { userId: true },
      });
      const memberSet = new Set(memberships.map((m) => m.userId));
      if (userIds.some((id) => !memberSet.has(id))) {
        throw httpError(400, 'INVALID_MEMBER', 'All assigned users must belong to this organization');
      }
    }

    await prisma.$transaction(async (tx) => {
      await tx.facilityAssignment.deleteMany({ where: { facilityId: facility.id } });
      if (parsed.data.assignments.length > 0) {
        await tx.facilityAssignment.createMany({
          data: parsed.data.assignments.map((a) => ({
            facilityId: facility.id,
            userId: a.userId,
            role: a.role,
          })),
        });
      }
    });

    const updated = await prisma.facility.findUnique({
      where: { id: facility.id },
      include: {
        assignments: {
          include: { user: { select: { id: true, fullName: true, email: true } } },
        },
      },
    });

    res.json({ success: true, data: { facility: updated } });
  })
);
