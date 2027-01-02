import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, httpError } from '../lib/http.js';
import { prisma } from '../lib/prisma.js';
import { requireAuth, requireCsrf, requireOrganization, requireRole } from '../middleware/auth.js';
import { computeZoneLoad } from '../services/zoneLoadCalculator.js';
import { energyBuckets, latestReadings } from '../services/energyRollup.js';
import { hourlyRate, localParts } from '../services/tariffs.js';

export const facilitiesRouter = Router();

function isTimeZone(timeZone) {
  try {
    return Boolean(new Intl.DateTimeFormat('en', { timeZone }));
  } catch {
    return false;
  }
}

const facilityBodySchema = z.object({
  name: z.string().trim().min(2).max(120),
  address: z.string().trim().min(2).max(240),
  cityName: z.string().trim().max(120).optional(),
  facilityType: z.enum(['FACTORY', 'HOTEL', 'HOSPITAL', 'COMMERCIAL', 'INDUSTRIAL', 'CIVILIAN']),
  buildingAreaSqm: z.coerce.number().positive().max(10_000_000),
  operatingSchedule: z.string().trim().min(2).max(120),
  energyTariff: z.string().trim().min(2).max(120),
  gridConnection: z.string().trim().min(2).max(120),
  timeZone: z.string().trim().min(2).max(80).refine(isTimeZone, 'Choose a valid time zone'),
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

const round2 = (value) => Math.round(value * 100) / 100;

async function buildFacilityDashboard(facility) {
  const now = new Date();
  const [hours, [latest], forecast, assets, assetReadings, alerts] = await Promise.all([
    energyBuckets({ facilityIds: [facility.id], since: new Date(now.getTime() - 30 * 86400000), until: now }),
    latestReadings([facility.id]),
    prisma.forecastRun.findFirst({ where: { facilityId: facility.id, status: 'COMPLETED', origin: { not: 'SIMULATED' } }, orderBy: { createdAt: 'desc' }, include: { points: { where: { targetAt: { gte: now } }, orderBy: { targetAt: 'asc' }, take: 24 } } }),
    prisma.energyAsset.findMany({ where: { facilityId: facility.id }, orderBy: { createdAt: 'asc' } }),
    prisma.energyMeasurement.findMany({
      where: { facilityId: facility.id, assetId: { not: null }, dataSource: { not: 'SIMULATED' }, recordedAt: { gte: new Date(now.getTime() - 30 * 86400000) } },
      distinct: ['assetId'], orderBy: { recordedAt: 'desc' }, select: { assetId: true, powerDemandKw: true },
    }),
    prisma.alert.findMany({ where: { facilityId: facility.id, organizationId: facility.organizationId, status: { not: 'RESOLVED' } }, orderBy: { createdAt: 'desc' }, take: 20 }),
  ]);
  const daily = new Map();
  for (const hour of hours) {
    const { day } = localParts(hour.start, facility.timeZone);
    const row = daily.get(day) ?? { label: day, consumptionKwh: 0, solarKwh: 0, gridKwh: 0, batteryKwh: 0, generatorKwh: 0, unattributedKwh: 0, costUsd: 0 };
    const rate = hour.purchasedKwh > 0 ? hourlyRate(facility, hour.start) : 0;
    row.consumptionKwh += hour.kwh;
    for (const field of ['solarKwh', 'gridKwh', 'batteryKwh', 'generatorKwh', 'unattributedKwh']) row[field] += hour[field];
    // An unknown price or source makes the day's cost unknown, not zero.
    row.costUsd = row.costUsd == null || rate == null || !hour.sourcesComplete ? null : row.costUsd + hour.purchasedKwh * rate;
    daily.set(day, row);
  }
  const days = [...daily.values()];
  const history = days.slice(-14).map((row) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, typeof value === 'number' ? round2(value) : value])));
  const metrics = buildFacilityMetrics(facility, latest, alerts.length);
  metrics.dailyKwh = daily.has(localParts(now, facility.timeZone).day) ? round2(daily.get(localParts(now, facility.timeZone).day).consumptionKwh) : null;
  metrics.monthlyCostUsd = days.length && days.every((day) => day.costUsd != null) ? round2(days.reduce((sum, day) => sum + day.costUsd, 0)) : null;
  const readingByAsset = new Map(assetReadings.map((reading) => [reading.assetId, reading.powerDemandKw]));
  return {
    metrics, history,
    forecastGranularity: forecast?.granularity ?? null,
    forecasts: (forecast?.points ?? []).map((point) => ({ targetAt: point.targetAt, predictedKwh: point.predictedKwh, lowerBoundKwh: point.lowerBoundKwh, upperBoundKwh: point.upperBoundKwh })),
    assets: assets.map((asset) => ({ id: asset.id, name: asset.name, type: asset.assetType, capacity: `${asset.capacityKw} kW`, status: asset.status, outputKw: readingByAsset.get(asset.id) ?? null })),
    alerts: alerts.map((alert) => ({ id: alert.id, severity: alert.severity.toLowerCase(), title: alert.title, message: alert.message, status: alert.status, invoiceId: alert.metadata?.invoiceId ?? null, timestamp: alert.createdAt })),
    efficiencyIndicators: { score: null, grade: null, euiKwhPerSqm: null, powerFactor: null, renewableSharePct: metrics.renewablePct },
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
        _count: { select: { alerts: { where: { status: { not: 'RESOLVED' } } } } },
        assignments: {
          include: { user: { select: { id: true, fullName: true, email: true } } },
        },
      },
    });

    const latest = new Map((await latestReadings(facilities.map((facility) => facility.id))).map((reading) => [reading.facilityId, reading]));

    res.json({
      success: true,
      data: {
        facilities: facilities.map((facility) => ({
          ...facility,
          metrics: buildFacilityMetrics(facility, latest.get(facility.id), facility._count.alerts),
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
    if (req.tenant.kind === 'PROVIDER') {
      throw httpError(403, 'PROVIDER_CANNOT_CREATE_FACILITIES', 'Electricity Provider organizations cannot create consumer facilities');
    }

    const parsed = facilityBodySchema.safeParse(req.body);
    if (!parsed.success) {
      throw httpError(400, 'INVALID_FACILITY', parsed.error.issues[0]?.path[0] === 'timeZone' ? 'Choose a valid time zone' : 'Provide valid facility details');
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
      throw httpError(400, 'INVALID_FACILITY', parsed.error.issues[0]?.path[0] === 'timeZone' ? 'Choose a valid time zone' : 'Provide valid facility update fields');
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
