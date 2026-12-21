import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, httpError } from '../lib/http.js';
import { enqueueJob, QUEUES } from '../lib/jobQueue.js';
import { prisma } from '../lib/prisma.js';
import { requireAuth, requireCsrf, requireOrganization, requireRole } from '../middleware/auth.js';
import { aggregateMeasurements, FORECAST_ALGORITHMS } from '../services/forecastingEngine.js';

export const forecastingRouter = Router();

const runForecastSchema = z.object({
  facilityId: z.string().min(1),
  granularity: z.enum(['TEN_MINUTES', 'HOURLY', 'DAILY']).default('TEN_MINUTES'),
  horizonCount: z.coerce.number().int().min(4).max(72).optional(),
  algorithm: z
    .enum(['SEASONAL_MOVING_AVG', 'EXPONENTIAL_SMOOTHING'])
    .default('SEASONAL_MOVING_AVG'),
});

forecastingRouter.use(requireAuth, requireOrganization);

forecastingRouter.get(
  '/',
  requireRole('OWNER', 'MANAGER', 'ANALYST', 'TECHNICIAN'),
  asyncHandler(async (req, res) => {
    const org = await prisma.organization.findUnique({ where: { id: req.tenant.organizationId }, select: { kind: true } });
    const isProvider = org?.kind === 'PROVIDER';
    const facilityWhere = isProvider
      ? { providerId: req.tenant.organizationId, providerConnectionStatus: 'APPROVED' }
      : { organizationId: req.tenant.organizationId };
    const facilityId = typeof req.query.facilityId === 'string' && req.query.facilityId !== 'all'
      ? req.query.facilityId
      : undefined;
    const granularity =
      ['TEN_MINUTES', 'HOURLY', 'DAILY'].includes(req.query.granularity)
        ? req.query.granularity
        : undefined;

    const [facilities, runs] = await Promise.all([
      prisma.facility.findMany({
        where: facilityWhere,
        select: { id: true, name: true, facilityType: true, energyTariff: true },
        orderBy: { name: 'asc' },
      }),
      prisma.forecastRun.findMany({
        where: {
          ...(isProvider ? { facility: { providerId: req.tenant.organizationId, providerConnectionStatus: 'APPROVED' } } : { organizationId: req.tenant.organizationId }),
          origin: { not: 'SIMULATED' },
          ...(facilityId ? { facilityId } : {}),
          ...(granularity ? { granularity } : {}),
        },
        include: {
          facility: { select: { id: true, name: true } },
          points: { orderBy: { targetAt: 'asc' } },
        },
        orderBy: { createdAt: 'desc' },
        take: 20,
      }),
    ]);

    const algorithms = Object.values(FORECAST_ALGORITHMS).map(({ id, label, origin, minBuckets }) => ({
      id,
      label,
      origin,
      minBuckets,
    }));

    res.json({
      success: true,
      data: { facilities, algorithms, runs },
    });
  })
);

forecastingRouter.get(
  '/:runId',
  requireRole('OWNER', 'MANAGER', 'ANALYST', 'TECHNICIAN'),
  asyncHandler(async (req, res) => {
    const run = await prisma.forecastRun.findFirst({
      where: {
        id: req.params.runId,
        OR: [
          { organizationId: req.tenant.organizationId },
          { facility: { providerId: req.tenant.organizationId, providerConnectionStatus: 'APPROVED' } },
        ],
      },
      include: {
        facility: { select: { id: true, name: true, energyTariff: true } },
        points: { orderBy: { targetAt: 'asc' } },
      },
    });
    if (!run || run.origin === 'SIMULATED') throw httpError(404, 'FORECAST_NOT_FOUND', 'Forecast run not found');

    res.json({ success: true, data: { run } });
  })
);

forecastingRouter.post(
  '/run',
  requireCsrf,
  requireRole('OWNER', 'MANAGER', 'ANALYST'),
  asyncHandler(async (req, res) => {
    const parsed = runForecastSchema.safeParse(req.body);
    if (!parsed.success) {
      throw httpError(400, 'INVALID_FORECAST_REQUEST', 'Provide valid forecasting parameters');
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

    const horizonCount =
      parsed.data.horizonCount ?? (parsed.data.granularity === 'DAILY' ? 14 : parsed.data.granularity === 'TEN_MINUTES' ? 6 : 24);
    const algoMeta = FORECAST_ALGORITHMS[parsed.data.algorithm];

    const run = await prisma.forecastRun.create({
      data: {
        organizationId: facility.organizationId,
        facilityId: facility.id,
        requestedById: req.auth.userId,
        granularity: parsed.data.granularity,
        horizonCount,
        algorithm: algoMeta.id,
        origin: algoMeta.origin,
        status: 'QUEUED',
      },
      include: {
        facility: { select: { id: true, name: true } },
      },
    });

    const queue = await enqueueJob(
      QUEUES.FORECASTING,
      { forecastRunId: run.id },
      { app: req.app }
    );

    res.status(202).json({
      success: true,
      data: { run, queue },
    });
  })
);

forecastingRouter.post(
  '/:runId/reconcile',
  requireCsrf,
  requireRole('OWNER', 'MANAGER', 'ANALYST'),
  asyncHandler(async (req, res) => {
    const run = await prisma.forecastRun.findFirst({
      where: {
        id: req.params.runId,
        OR: [
          { organizationId: req.tenant.organizationId },
          { facility: { providerId: req.tenant.organizationId, providerConnectionStatus: 'APPROVED' } },
        ],
      },
      include: { points: { orderBy: { targetAt: 'asc' } } },
    });
    if (!run || run.origin === 'SIMULATED') throw httpError(404, 'FORECAST_NOT_FOUND', 'Forecast run not found');
    if (!run.points.length) {
      res.json({ success: true, data: { run, matchedPoints: 0 } });
      return;
    }

    const start = run.points[0].targetAt;
    const end = new Date(run.points[run.points.length - 1].targetAt.getTime() + 24 * 60 * 60 * 1000);
    const measurements = await prisma.energyMeasurement.findMany({
      where: {
        organizationId: req.tenant.organizationId,
        facilityId: run.facilityId,
        dataSource: { not: 'SIMULATED' },
        recordedAt: { gte: start, lte: end },
      },
      orderBy: { recordedAt: 'asc' },
    });

    const buckets = aggregateMeasurements(measurements, run.granularity);
    const bucketMap = new Map(buckets.map((b) => [b.timestamp, b]));

    let matchedPoints = 0;
    const updates = [];
    const actuals = [];
    const preds = [];

    for (const pt of run.points) {
      const key = new Date(pt.targetAt);
      if (run.granularity === 'DAILY') key.setUTCHours(0, 0, 0, 0);
      else if (run.granularity === 'TEN_MINUTES') key.setUTCMinutes(Math.floor(key.getUTCMinutes() / 10) * 10, 0, 0);
      else key.setUTCMinutes(0, 0, 0);
      const bucket = bucketMap.get(key.toISOString());
      if (bucket) {
        matchedPoints += 1;
        actuals.push(bucket.actualKwh);
        preds.push(pt.predictedKwh);
        updates.push(
          prisma.forecastPoint.update({
            where: { id: pt.id },
            data: {
              actualKwh: bucket.actualKwh,
              actualDemandKw: bucket.actualDemandKw,
            },
          })
        );
      }
    }

    if (updates.length) {
      let absSum = 0;
      let pctSum = 0;
      let pctCount = 0;
      let sqSum = 0;
      for (let i = 0; i < actuals.length; i += 1) {
        const err = Math.abs(actuals[i] - preds[i]);
        absSum += err;
        sqSum += err * err;
        if (actuals[i] > 0.01) {
          pctSum += (err / actuals[i]) * 100;
          pctCount += 1;
        }
      }
      await prisma.$transaction([
        ...updates,
        prisma.forecastRun.update({
          where: { id: run.id },
          data: {
            maeKwh: Math.round((absSum / actuals.length) * 100) / 100,
            mapePct: pctCount ? Math.round((pctSum / pctCount) * 100) / 100 : null,
            rmseKwh: Math.round(Math.sqrt(sqSum / actuals.length) * 100) / 100,
          },
        }),
      ]);
    }

    const updatedRun = await prisma.forecastRun.findUnique({
      where: { id: run.id },
      include: {
        facility: { select: { id: true, name: true } },
        points: { orderBy: { targetAt: 'asc' } },
      },
    });

    res.json({ success: true, data: { run: updatedRun, matchedPoints } });
  })
);
