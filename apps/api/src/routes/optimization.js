import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, httpError } from '../lib/http.js';
import { enqueueJob, QUEUES } from '../lib/jobQueue.js';
import { prisma } from '../lib/prisma.js';
import { facilityScope, requireAuth, requireCsrf, requireOrganization, requireRole } from '../middleware/auth.js';
import { recordAuditLog } from '../services/auditService.js';
import { env } from '../config/env.js';
import { simulatedAssetsSchema } from './assets.js';

export const optimizationRouter = Router();

const runOptimizationSchema = z
  .object({
    facilityId: z.string().min(1),
    name: z.string().trim().min(2).max(100).default('24h Dispatch Optimization'),
    objective: z
      .enum(['BALANCED', 'MINIMIZE_COST', 'MAXIMIZE_RENEWABLES', 'PEAK_SHAVING'])
      .default('BALANCED'),
    offPeakRate: z.coerce.number().min(0.01).max(5).optional(),
    shoulderRate: z.coerce.number().min(0.01).max(5).optional(),
    peakRate: z.coerce.number().min(0.01).max(5).optional(),
    peakStartHour: z.coerce.number().int().min(0).max(23).default(16),
    peakEndHour: z.coerce.number().int().min(0).max(23).default(21),
    maxGridImportKw: z.coerce.number().positive().max(100_000).optional(),
    minBatterySocPct: z.coerce.number().min(5).max(80).default(15),
    maxBatterySocPct: z.coerce.number().min(20).max(100).default(95),
    batteryChargeLimitKw: z.coerce.number().positive().max(50_000).optional(),
    batteryDischargeLimitKw: z.coerce.number().positive().max(50_000).optional(),
    allowGenerator: z.boolean().default(true),
    generatorCostPerKwh: z.coerce.number().min(0.01).max(5).optional(),
    generatorMaxKw: z.coerce.number().nonnegative().max(50_000).optional(),
    includeSimulatedData: z.boolean().optional().default(false),
    // Used only together with includeSimulatedData.
    simulatedAssets: simulatedAssetsSchema.optional(),
    simulatedMeasurementIds: z.array(z.string().min(1)).max(96).optional(),
  })
  .refine((data) => data.minBatterySocPct < data.maxBatterySocPct, {
    message: 'Minimum battery SoC must be less than maximum battery SoC',
  }).refine((data) => {
    const rates = [data.offPeakRate, data.shoulderRate, data.peakRate];
    return rates.every((value) => value === undefined) || rates.every((value) => value !== undefined);
  }, {
    message: 'Provide all three tariff rates or leave all three blank',
  });

const reviewSchema = z.object({
  status: z.enum(['AWAITING_REVIEW', 'COMPLETED', 'NEEDS_WORK', 'REJECTED']),
  reviewNote: z.string().trim().max(400).optional().default(''),
}).refine((data) => !['AWAITING_REVIEW', 'NEEDS_WORK'].includes(data.status) || data.reviewNote.length >= 3, {
  message: 'Add a short work summary or explain what needs to be fixed',
});

optimizationRouter.use(requireAuth, requireOrganization);

function optimizationAvailability({ isProvider, providerAssets = [], localAssets = [], providerConnectionStatus }) {
  const assets = isProvider ? providerAssets : localAssets;
  if (!isProvider && providerConnectionStatus === 'APPROVED') {
    return {
      canOptimize: false,
      optimizationReason: 'Your provider controls the power supply. The provider must run optimization for its shared assets.',
      optimizationAssetTypes: [],
    };
  }
  const isUsable = (asset) => {
    if (['OFFLINE', 'FAULT', 'STANDBY'].includes(asset.status) || Number(asset.capacityKw || 0) <= 0) return false;
    if (['DIESEL_GENERATOR', 'NATURAL_GAS_GENERATOR'].includes(asset.assetType) &&
        (asset.fuelLevelLitres ?? asset.metadata?.fuelLevelLitres) != null &&
        Number(asset.fuelLevelLitres ?? asset.metadata?.fuelLevelLitres) <= 0) return false;
    if (!['GRID_CONNECTION', 'SOLAR_PANELS', 'BATTERY_STORAGE', 'DIESEL_GENERATOR', 'NATURAL_GAS_GENERATOR'].includes(asset.assetType)) return false;
    if (asset.assetType === 'BATTERY_STORAGE') {
      return Number(asset.metadata?.energyCapacityKwh) > 0 && asset.batteryChargePct != null;
    }
    return true;
  };
  const availableAssets = assets.filter(isUsable);
  const customerAssets = isProvider ? localAssets.filter(isUsable) : [];
  const optimizationAssetTypes = [...new Set([...availableAssets, ...customerAssets].map((asset) => asset.assetType))];
  if (availableAssets.length > 0) return { canOptimize: true, optimizationReason: null, optimizationAssetTypes };
  if (assets.some((asset) => asset.assetType === 'BATTERY_STORAGE' && !['OFFLINE', 'FAULT'].includes(asset.status))) {
    return {
      canOptimize: false,
      optimizationReason: 'Add the battery energy capacity and current charge level before using it in optimization.',
      optimizationAssetTypes,
    };
  }
  if (assets.some((asset) =>
    ['DIESEL_GENERATOR', 'NATURAL_GAS_GENERATOR'].includes(asset.assetType) &&
    (asset.fuelLevelLitres ?? asset.metadata?.fuelLevelLitres) != null &&
    Number(asset.fuelLevelLitres ?? asset.metadata?.fuelLevelLitres) <= 0
  )) {
    return { canOptimize: false, optimizationReason: 'The configured generator fuel is empty. Update the verified fuel level before running optimization.', optimizationAssetTypes };
  }
  return {
    canOptimize: false,
    optimizationReason: isProvider
      ? 'Add provider supply assets before running optimization.'
      : 'Add a facility power asset before running optimization.',
    optimizationAssetTypes,
  };
}

optimizationRouter.get(
  '/',
  requireRole('OWNER', 'MANAGER', 'ANALYST', 'TECHNICIAN'),
  asyncHandler(async (req, res) => {
    const isProvider = req.tenant.kind === 'PROVIDER';
    const org = isProvider ? await prisma.organization.findUnique({ where: { id: req.tenant.organizationId }, select: { supplyAssets: true } }) : null;
    const isTechnician = req.tenant.role === 'TECHNICIAN';
    const facilityWhere = facilityScope(req.tenant);
    const facilityId =
      typeof req.query.facilityId === 'string' && req.query.facilityId !== 'all'
        ? req.query.facilityId
        : undefined;

    const [facilities, runs] = await Promise.all([
      prisma.facility.findMany({
        where: facilityWhere,
        select: {
          id: true, name: true, facilityType: true, energyTariff: true, gridConnection: true,
          providerConnectionStatus: true,
          energyAssets: { select: { assetType: true, status: true, capacityKw: true, batteryChargePct: true, metadata: true } },
          ...(isTechnician && !isProvider ? { assignments: { where: { userId: req.auth.userId }, select: { id: true } } } : {}),
        },
        orderBy: { name: 'asc' },
      }).then((items) => items.map((facility) => ({
        ...facility,
        assignedToCurrentUser: isProvider || (facility.assignments?.length ?? 0) > 0,
        ...optimizationAvailability({
          isProvider,
          providerAssets: Array.isArray(org?.supplyAssets) ? org.supplyAssets : [],
          localAssets: facility.energyAssets.filter((asset) => !['OFFLINE', 'FAULT'].includes(asset.status)),
          providerConnectionStatus: facility.providerConnectionStatus,
        }),
        energyAssets: undefined,
        assignments: undefined,
      }))),
      prisma.optimizationRun.findMany({
        where: {
          ...(isProvider ? { facility: { providerId: req.tenant.organizationId, providerConnectionStatus: 'APPROVED' } } : { organizationId: req.tenant.organizationId }),
          ...(facilityId ? { facilityId } : {}),
        },
        include: {
          facility: {
            select: {
              id: true, name: true,
              energyAssets: { select: { assetType: true, status: true, capacityKw: true, batteryChargePct: true, metadata: true } },
              provider: { select: { supplyAssets: true } },
              ...(isTechnician && !isProvider ? { assignments: { where: { userId: req.auth.userId }, select: { id: true } } } : {}),
            },
          },
          recommendations: {
            orderBy: { createdAt: 'asc' },
            include: { reviewedBy: { select: { id: true, fullName: true } } },
          },
        },
        orderBy: { createdAt: 'desc' },
        take: 50,
      }).then((items) => items.filter((run) => (
        ['QUEUED', 'RUNNING', 'FAILED'].includes(run.status) ||
        run.assumptions?.simulationMode === true ||
        run.assumptions?.demandSource === 'RECENT_MEASUREMENTS' ||
        (String(run.assumptions?.demandSource || '').startsWith('LATEST_FORECAST') && ['BASELINE', 'MODEL'].includes(run.assumptions?.forecastOrigin))
      )).slice(0, 20).map((run) => {
        const providerAssets = run.inputs?.optimizerActorKind === 'PROVIDER' ? run.facility.provider?.supplyAssets : null;
        const facilityAssets = (run.inputs?.includeSimulatedData && run.inputs.simulatedAssets) || run.facility.energyAssets;
        const assets = [...facilityAssets, ...(Array.isArray(providerAssets) ? providerAssets : [])];
        const types = new Set(assets.filter((asset) => !['OFFLINE', 'FAULT', 'STANDBY'].includes(asset.status)).map((asset) => asset.assetType));
        const hasBattery = assets.some((asset) =>
          asset.assetType === 'BATTERY_STORAGE' && !['OFFLINE', 'FAULT', 'STANDBY'].includes(asset.status) &&
          Number(asset.metadata?.energyCapacityKwh) > 0 && asset.batteryChargePct != null
        );
        const hasGenerator = types.has('DIESEL_GENERATOR') || types.has('NATURAL_GAS_GENERATOR');
        return {
          ...run,
          canSubmitWork: isProvider || (run.facility.assignments?.length ?? 0) > 0,
          facility: { id: run.facility.id, name: run.facility.name },
          recommendations: run.recommendations.filter((recommendation) => {
            if (['BATTERY_ARBITRAGE', 'BATTERY_SUPPORT'].includes(recommendation.category)) return hasBattery;
            if (recommendation.category === 'PEAK_SHAVING') {
              if (!types.has('GRID_CONNECTION')) return false;
              if (!hasBattery && /battery/i.test(recommendation.rationale)) return false;
              const impacts = recommendation.rationale.match(/from\s+([\d.]+)\s*kW\s+to\s+([\d.]+)\s*kW/i);
              if (impacts && Math.abs(Number(impacts[1]) - Number(impacts[2])) < 0.01) return false;
              return hasBattery || hasGenerator;
            }
            if (recommendation.category === 'GENERATOR_DISPATCH') {
              return hasGenerator && !/\bto\s+0\b|\b0\s+high-price|\b0\s+modeled\s+hours/i.test(recommendation.title);
            }
            if (recommendation.category === 'RENEWABLE_SELF_CONSUMPTION') return types.has('SOLAR_PANELS');
            return true;
          }),
        };
      })),
    ]);

    res.json({ success: true, data: { facilities, runs } });
  })
);

optimizationRouter.get(
  '/:runId',
  requireRole('OWNER', 'MANAGER', 'ANALYST', 'TECHNICIAN'),
  asyncHandler(async (req, res) => {
    const run = await prisma.optimizationRun.findFirst({
      where: {
        id: req.params.runId,
        OR: [
          {
            organizationId: req.tenant.organizationId,
          },
          { facility: { providerId: req.tenant.organizationId, providerConnectionStatus: 'APPROVED' } },
        ],
      },
      include: {
        facility: { select: { id: true, name: true, energyTariff: true } },
        recommendations: {
          orderBy: { createdAt: 'asc' },
          include: { reviewedBy: { select: { id: true, fullName: true } } },
        },
      },
    });
    if (!run) throw httpError(404, 'OPTIMIZATION_NOT_FOUND', 'Optimization run not found');
    res.json({ success: true, data: { run } });
  })
);

optimizationRouter.post(
  '/run',
  requireCsrf,
  requireRole('OWNER', 'MANAGER', 'ANALYST'),
  asyncHandler(async (req, res) => {
    const parsed = runOptimizationSchema.safeParse(req.body);
    if (!parsed.success) {
      const msg = parsed.error.issues[0]?.message || 'Invalid optimization parameters or constraints';
      throw httpError(400, 'INVALID_OPTIMIZATION_CONSTRAINTS', msg);
    }
    if (parsed.data.includeSimulatedData && env.NODE_ENV === 'production') {
      throw httpError(404, 'NOT_FOUND', 'Simulation optimization is unavailable');
    }

    const isProvider = req.tenant.kind === 'PROVIDER';
    const facility = await prisma.facility.findFirst({
      where: {
        id: parsed.data.facilityId,
        ...facilityScope(req.tenant),
      },
      select: {
        id: true, name: true, organizationId: true, providerConnectionStatus: true,
        energyAssets: { select: { assetType: true, status: true, capacityKw: true, batteryChargePct: true, metadata: true } },
        provider: { select: { supplyAssets: true } },
      },
    });
    if (!facility) throw httpError(404, 'FACILITY_NOT_FOUND', 'Facility not found');

    const facilityAssets = (parsed.data.includeSimulatedData && parsed.data.simulatedAssets) || facility.energyAssets;
    const availability = optimizationAvailability({
      isProvider,
      providerAssets: isProvider && Array.isArray(facility.provider?.supplyAssets) ? facility.provider.supplyAssets : [],
      localAssets: facilityAssets.filter((asset) => !['OFFLINE', 'FAULT'].includes(asset.status)),
      providerConnectionStatus: facility.providerConnectionStatus,
    });
    if (!availability.canOptimize) throw httpError(409, 'OPTIMIZATION_ASSETS_REQUIRED', availability.optimizationReason);

    const { facilityId, name, objective, ...inputs } = parsed.data;
    inputs.optimizerActorKind = isProvider ? 'PROVIDER' : 'ORGANIZATION';
    const run = await prisma.optimizationRun.create({
      data: {
        organizationId: req.tenant.organizationId,
        facilityId,
        requestedById: req.auth.userId,
        name,
        objective,
        status: 'QUEUED',
        inputs,
        assumptions: inputs.includeSimulatedData ? { simulationMode: true } : undefined,
      },
      include: {
        facility: { select: { id: true, name: true } },
      },
    });

    const queue = await enqueueJob(
      QUEUES.OPTIMIZATION,
      { optimizationRunId: run.id },
      { app: req.app }
    );

    res.status(202).json({ success: true, data: { run, queue } });
  })
);

optimizationRouter.patch(
  '/recommendations/:recommendationId',
  requireCsrf,
  requireRole('OWNER', 'MANAGER', 'TECHNICIAN'),
  asyncHandler(async (req, res) => {
    const parsed = reviewSchema.safeParse(req.body);
    if (!parsed.success) {
      throw httpError(400, 'INVALID_REVIEW', 'Provide a valid recommendation decision');
    }

    const existing = await prisma.optimizationRecommendation.findFirst({
      where: {
        id: req.params.recommendationId,
        OR: [
          { organizationId: req.tenant.organizationId },
          { optimizationRun: { facility: { providerId: req.tenant.organizationId, providerConnectionStatus: 'APPROVED' } } },
        ],
      },
      include: {
        optimizationRun: {
          select: {
            facilityId: true,
            facility: { select: { organizationId: true, providerId: true, providerConnectionStatus: true } },
          },
        },
      },
    });
    if (!existing) throw httpError(404, 'RECOMMENDATION_NOT_FOUND', 'Recommendation not found');

    const isTechnician = req.tenant.role === 'TECHNICIAN';
    const isManager = ['OWNER', 'MANAGER'].includes(req.tenant.role);
    if (isTechnician && parsed.data.status !== 'AWAITING_REVIEW') {
      throw httpError(403, 'MANAGER_REVIEW_REQUIRED', 'Only an owner or manager can approve, return, or dismiss this work');
    }
    if (isManager && parsed.data.status === 'AWAITING_REVIEW') {
      throw httpError(400, 'TECHNICIAN_SUBMISSION_REQUIRED', 'A technician must submit the completed work for review');
    }
    if (parsed.data.status === 'AWAITING_REVIEW' && !['PENDING', 'NEEDS_WORK'].includes(existing.status)) {
      throw httpError(409, 'INVALID_RECOMMENDATION_STATE', 'This recommendation is not waiting for technician work');
    }
    if (['COMPLETED', 'NEEDS_WORK'].includes(parsed.data.status) && existing.status !== 'AWAITING_REVIEW') {
      throw httpError(409, 'INVALID_RECOMMENDATION_STATE', 'A manager can review only work submitted by a technician');
    }
    if (parsed.data.status === 'REJECTED' && !['PENDING', 'NEEDS_WORK'].includes(existing.status)) {
      throw httpError(409, 'INVALID_RECOMMENDATION_STATE', 'Only work that has not been submitted for review can be dismissed');
    }
    if (isTechnician) {
      const facility = existing.optimizationRun.facility;
      if (facility.organizationId === req.tenant.organizationId) {
        const assignment = await prisma.facilityAssignment.findUnique({
          where: { facilityId_userId: { facilityId: existing.optimizationRun.facilityId, userId: req.auth.userId } },
          select: { id: true },
        });
        if (!assignment) throw httpError(403, 'FACILITY_NOT_ASSIGNED', 'A technician can submit work only for an assigned facility');
      } else if (facility.providerId !== req.tenant.organizationId || facility.providerConnectionStatus !== 'APPROVED') {
        throw httpError(403, 'FACILITY_NOT_ASSIGNED', 'A technician can submit work only for a facility assigned to their organization');
      }
    }

    const recommendation = await prisma.optimizationRecommendation.update({
      where: { id: existing.id },
      data: {
        status: parsed.data.status,
        ...(parsed.data.status === 'AWAITING_REVIEW'
          ? { workSummary: parsed.data.reviewNote, reviewNote: null }
          : { reviewNote: parsed.data.reviewNote || null }),
        reviewedById: req.auth.userId,
        reviewedAt: new Date(),
      },
      include: {
        reviewedBy: { select: { id: true, fullName: true } },
      },
    });

    await recordAuditLog({
      organizationId: req.tenant.organizationId,
      userId: req.auth.userId,
      action: `RECOMMENDATION_${parsed.data.status}`,
      resourceType: 'OptimizationRecommendation',
      resourceId: recommendation.id,
      req,
    });

    res.json({ success: true, data: { recommendation } });
  })
);
