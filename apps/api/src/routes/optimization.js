import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, httpError } from '../lib/http.js';
import { enqueueJob, QUEUES } from '../lib/jobQueue.js';
import { prisma } from '../lib/prisma.js';
import { requireAuth, requireCsrf, requireOrganization, requireRole } from '../middleware/auth.js';
import { recordAuditLog } from '../services/auditService.js';
import { env } from '../config/env.js';

export const optimizationRouter = Router();

const runOptimizationSchema = z
  .object({
    facilityId: z.string().min(1),
    name: z.string().trim().min(2).max(100).default('24h Dispatch Optimization'),
    objective: z
      .enum(['BALANCED', 'MINIMIZE_COST', 'MAXIMIZE_RENEWABLES', 'PEAK_SHAVING'])
      .default('BALANCED'),
    offPeakRate: z.coerce.number().min(0.01).max(5).default(0.09),
    shoulderRate: z.coerce.number().min(0.01).max(5).default(0.15),
    peakRate: z.coerce.number().min(0.01).max(5).default(0.26),
    peakStartHour: z.coerce.number().int().min(0).max(23).default(16),
    peakEndHour: z.coerce.number().int().min(0).max(23).default(21),
    maxGridImportKw: z.coerce.number().positive().max(100_000).default(220),
    minBatterySocPct: z.coerce.number().min(5).max(80).default(15),
    maxBatterySocPct: z.coerce.number().min(20).max(100).default(95),
    batteryChargeLimitKw: z.coerce.number().positive().max(50_000).optional(),
    batteryDischargeLimitKw: z.coerce.number().positive().max(50_000).optional(),
    allowGenerator: z.boolean().default(true),
    generatorCostPerKwh: z.coerce.number().min(0.05).max(5).default(0.32),
    generatorMaxKw: z.coerce.number().nonnegative().max(50_000).optional(),
    includeSimulatedData: z.boolean().optional().default(false),
  })
  .refine((data) => data.minBatterySocPct < data.maxBatterySocPct, {
    message: 'Minimum battery SoC must be less than maximum battery SoC',
  });

const reviewSchema = z.object({
  status: z.enum(['APPROVED', 'REJECTED']),
  reviewNote: z.string().trim().max(400).optional().default(''),
});

optimizationRouter.use(requireAuth, requireOrganization);

optimizationRouter.get(
  '/',
  requireRole('OWNER', 'MANAGER', 'ANALYST'),
  asyncHandler(async (req, res) => {
    const org = await prisma.organization.findUnique({ where: { id: req.tenant.organizationId }, select: { kind: true } });
    const isProvider = org?.kind === 'PROVIDER';
    const facilityWhere = isProvider
      ? { providerId: req.tenant.organizationId, providerConnectionStatus: 'APPROVED' }
      : { organizationId: req.tenant.organizationId };
    const facilityId =
      typeof req.query.facilityId === 'string' && req.query.facilityId !== 'all'
        ? req.query.facilityId
        : undefined;

    const [facilities, runs] = await Promise.all([
      prisma.facility.findMany({
        where: facilityWhere,
        select: { id: true, name: true, facilityType: true, energyTariff: true, gridConnection: true },
        orderBy: { name: 'asc' },
      }),
      prisma.optimizationRun.findMany({
        where: {
          ...(isProvider ? { facility: { providerId: req.tenant.organizationId, providerConnectionStatus: 'APPROVED' } } : { organizationId: req.tenant.organizationId }),
          ...(facilityId ? { facilityId } : {}),
        },
        include: {
          facility: { select: { id: true, name: true } },
          recommendations: {
            orderBy: { createdAt: 'asc' },
            include: { reviewedBy: { select: { id: true, fullName: true } } },
          },
        },
        orderBy: { createdAt: 'desc' },
        take: 50,
      }).then((items) => items.filter((run) => (
        run.assumptions?.simulationMode === true ||
        run.assumptions?.demandSource === 'RECENT_MEASUREMENTS' ||
        (run.assumptions?.demandSource === 'LATEST_FORECAST' && ['BASELINE', 'MODEL'].includes(run.assumptions?.forecastOrigin))
      )).slice(0, 20)),
    ]);

    res.json({ success: true, data: { facilities, runs } });
  })
);

optimizationRouter.get(
  '/:runId',
  requireRole('OWNER', 'MANAGER', 'ANALYST'),
  asyncHandler(async (req, res) => {
    const run = await prisma.optimizationRun.findFirst({
      where: {
        id: req.params.runId,
        OR: [
          { organizationId: req.tenant.organizationId },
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
    const dataSourceValid = run.assumptions?.simulationMode === true || run.assumptions?.demandSource === 'RECENT_MEASUREMENTS' ||
      (run.assumptions?.demandSource === 'LATEST_FORECAST' && ['BASELINE', 'MODEL'].includes(run.assumptions?.forecastOrigin));
    if (!dataSourceValid) throw httpError(404, 'OPTIMIZATION_NOT_FOUND', 'Optimization run not found');

    res.json({ success: true, data: { run } });
  })
);

optimizationRouter.post(
  '/run',
  requireCsrf,
  requireRole('OWNER', 'MANAGER'),
  asyncHandler(async (req, res) => {
    const parsed = runOptimizationSchema.safeParse(req.body);
    if (!parsed.success) {
      const msg = parsed.error.issues[0]?.message || 'Invalid optimization parameters or constraints';
      throw httpError(400, 'INVALID_OPTIMIZATION_CONSTRAINTS', msg);
    }
    if (parsed.data.includeSimulatedData && env.NODE_ENV === 'production') {
      throw httpError(404, 'NOT_FOUND', 'Simulation optimization is unavailable');
    }

    const org = await prisma.organization.findUnique({ where: { id: req.tenant.organizationId }, select: { kind: true } });
    const facility = await prisma.facility.findFirst({
      where: {
        id: parsed.data.facilityId,
        ...(org?.kind === 'PROVIDER'
          ? { providerId: req.tenant.organizationId, providerConnectionStatus: 'APPROVED' }
          : { organizationId: req.tenant.organizationId }),
      },
      select: { id: true, name: true, organizationId: true },
    });
    if (!facility) throw httpError(404, 'FACILITY_NOT_FOUND', 'Facility not found');

    const { facilityId, name, objective, ...inputs } = parsed.data;
    const run = await prisma.optimizationRun.create({
      data: {
        organizationId: facility.organizationId,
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
  requireRole('OWNER', 'MANAGER'),
  asyncHandler(async (req, res) => {
    const parsed = reviewSchema.safeParse(req.body);
    if (!parsed.success) {
      throw httpError(400, 'INVALID_REVIEW', 'Provide a valid recommendation decision');
    }

    const existing = await prisma.optimizationRecommendation.findFirst({
      where: {
        id: req.params.recommendationId,
        organizationId: req.tenant.organizationId,
      },
    });
    if (!existing) throw httpError(404, 'RECOMMENDATION_NOT_FOUND', 'Recommendation not found');

    const recommendation = await prisma.optimizationRecommendation.update({
      where: { id: existing.id },
      data: {
        status: parsed.data.status,
        reviewNote: parsed.data.reviewNote || null,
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
