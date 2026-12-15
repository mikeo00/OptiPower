import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, httpError } from '../lib/http.js';
import { prisma } from '../lib/prisma.js';
import { requireAuth, requireCsrf, requireOrganization, requireRole } from '../middleware/auth.js';

export const facilitiesRouter = Router();

const facilityBodySchema = z.object({
  name: z.string().trim().min(2).max(120),
  address: z.string().trim().min(2).max(240),
  facilityType: z.enum(['FACTORY', 'HOTEL', 'HOSPITAL', 'COMMERCIAL', 'INDUSTRIAL']),
  buildingAreaSqm: z.coerce.number().positive().max(10_000_000),
  operatingSchedule: z.string().trim().min(2).max(120),
  energyTariff: z.string().trim().min(2).max(120),
  gridConnection: z.string().trim().min(2).max(120),
  timeZone: z.string().trim().min(2).max(80),
  latitude: z.coerce.number().min(-90).max(90).nullable().optional(),
  longitude: z.coerce.number().min(-180).max(180).nullable().optional(),
});

const listQuerySchema = z.object({
  search: z.string().trim().optional().default(''),
  type: z.enum(['ALL', 'FACTORY', 'HOTEL', 'HOSPITAL', 'COMMERCIAL', 'INDUSTRIAL']).optional().default('ALL'),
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

function hashSeed(input) {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function buildFacilityMetrics(facility) {
  const seed = hashSeed(facility.id);
  const areaFactor = Math.max(0.5, facility.buildingAreaSqm / 2500);
  const currentConsumptionKw = Math.round((85 + (seed % 140)) * areaFactor);
  const dailyKwh = Math.round(currentConsumptionKw * 18.5);
  const monthlyCostUsd = Math.round(dailyKwh * 30 * 0.14 * 100) / 100;
  const renewablePct = 22 + (seed % 42);
  const efficiencyScore = Math.min(96, 68 + Math.round(renewablePct * 0.45));
  const activeAlerts = seed % 4;
  return {
    currentConsumptionKw,
    dailyKwh,
    monthlyCostUsd,
    renewablePct,
    efficiencyScore,
    activeAlerts,
  };
}

function buildFacilityDashboard(facility) {
  const seed = hashSeed(facility.id);
  const metrics = buildFacilityMetrics(facility);

  const history = Array.from({ length: 14 }, (_, idx) => {
    const wave = 0.86 + 0.28 * Math.sin((idx + (seed % 5)) * 0.6);
    const consumptionKwh = Math.round(metrics.dailyKwh * wave);
    const solarKwh = Math.round(consumptionKwh * (metrics.renewablePct / 100));
    const gridKwh = Math.max(0, consumptionKwh - solarKwh);
    const predictedKwh = Math.round(consumptionKwh * (0.95 + ((idx + seed) % 5) * 0.025));
    const costUsd = Math.round(gridKwh * 0.14 * 100) / 100;
    return {
      label: `Day ${idx + 1}`,
      consumptionKwh,
      solarKwh,
      gridKwh,
      predictedKwh,
      costUsd,
    };
  });

  const forecasts = Array.from({ length: 7 }, (_, idx) => {
    const base = Math.round(metrics.dailyKwh * (0.94 + ((idx + seed) % 4) * 0.03));
    return {
      label: `+${idx + 1}d`,
      predictedKwh: base,
      lowerBoundKwh: Math.round(base * 0.92),
      upperBoundKwh: Math.round(base * 1.08),
    };
  });

  const assets = [
    {
      id: `${facility.id}-grid`,
      name: 'Main Grid Incomer',
      type: 'Grid Connection',
      capacity: facility.gridConnection,
      status: 'Online',
      outputKw: Math.round(metrics.currentConsumptionKw * (1 - metrics.renewablePct / 100)),
    },
    {
      id: `${facility.id}-solar`,
      name: 'Rooftop Solar Array',
      type: 'Solar Panels',
      capacity: `${Math.round(metrics.currentConsumptionKw * 0.65)} kWp`,
      status: 'Generating',
      outputKw: Math.round(metrics.currentConsumptionKw * (metrics.renewablePct / 100)),
    },
    {
      id: `${facility.id}-battery`,
      name: 'BESS Storage Unit',
      type: 'Battery Storage',
      capacity: `${Math.round(metrics.currentConsumptionKw * 1.5)} kWh`,
      status: seed % 2 === 0 ? 'Charging' : 'Standby',
      outputKw: seed % 2 === 0 ? 24 : 0,
    },
    {
      id: `${facility.id}-meter`,
      name: 'Primary Smart Meter',
      type: 'Energy Meter',
      capacity: '1-min Telemetry',
      status: 'Online',
      outputKw: metrics.currentConsumptionKw,
    },
  ];

  const alerts =
    metrics.activeAlerts === 0
      ? []
      : [
          {
            id: `${facility.id}-alt-1`,
            severity: metrics.activeAlerts > 2 ? 'critical' : 'warning',
            title: 'Peak tariff window approaching — consider battery discharge',
            timestamp: '18m ago',
          },
          ...(metrics.activeAlerts > 1
            ? [
                {
                  id: `${facility.id}-alt-2`,
                  severity: 'info',
                  title: 'Power factor steady at 0.96 across main busbar',
                  timestamp: '1h ago',
                },
              ]
            : []),
        ];

  const efficiencyIndicators = {
    score: metrics.efficiencyScore,
    grade: metrics.efficiencyScore >= 85 ? 'A' : metrics.efficiencyScore >= 75 ? 'B' : 'C',
    euiKwhPerSqm: Math.round((metrics.dailyKwh * 365) / Math.max(100, facility.buildingAreaSqm)),
    powerFactor: 0.96,
    renewableSharePct: metrics.renewablePct,
  };

  return { metrics, history, forecasts, assets, alerts, efficiencyIndicators };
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
          metrics: buildFacilityMetrics(facility),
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
    const parsed = facilityBodySchema.safeParse(req.body);
    if (!parsed.success) {
      throw httpError(400, 'INVALID_FACILITY', 'Provide valid facility details');
    }

    const facility = await prisma.facility.create({
      data: {
        organizationId: req.tenant.organizationId,
        ...parsed.data,
        latitude: parsed.data.latitude ?? null,
        longitude: parsed.data.longitude ?? null,
      },
      include: {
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
        assignments: {
          include: { user: { select: { id: true, fullName: true, email: true } } },
        },
      },
    });
    if (!facility) throw httpError(404, 'FACILITY_NOT_FOUND', 'Facility not found');

    const dashboard = buildFacilityDashboard(facility);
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
      select: { id: true },
    });
    if (!existing) throw httpError(404, 'FACILITY_NOT_FOUND', 'Facility not found');

    const facility = await prisma.facility.update({
      where: { id: existing.id },
      data: parsed.data,
      include: {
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
