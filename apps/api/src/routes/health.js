import { Router } from 'express';
import { prisma } from '../lib/prisma.js';
import { requireAuth } from '../middleware/auth.js';

export const healthRouter = Router();

healthRouter.get('/', async (_req, res, next) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ success: true, data: { status: 'ok', database: 'connected', timestamp: new Date().toISOString() } });
  } catch (error) {
    next(Object.assign(error, { status: 503, code: 'DATABASE_UNAVAILABLE', message: 'Database is unavailable' }));
  }
});

healthRouter.get('/system', requireAuth, async (_req, res, next) => {
  try {
    const started = Date.now();
    await prisma.$queryRaw`SELECT 1`;
    const dbLatencyMs = Date.now() - started;

    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const [failedForecasts, failedOptimizations, failedReports] = await Promise.all([
      prisma.forecastRun.count({ where: { status: 'FAILED', createdAt: { gte: since } } }),
      prisma.optimizationRun.count({ where: { status: 'FAILED', createdAt: { gte: since } } }),
      prisma.report.count({ where: { status: 'FAILED', createdAt: { gte: since } } }),
    ]);

    const mem = process.memoryUsage();
    res.json({
      success: true,
      data: {
        status: 'ok',
        uptimeSeconds: Math.round(process.uptime()),
        dbLatencyMs,
        memoryMb: {
          rss: Math.round(mem.rss / 1024 / 1024),
          heapUsed: Math.round(mem.heapUsed / 1024 / 1024),
        },
        failedJobsLast24h: {
          forecasting: failedForecasts,
          optimization: failedOptimizations,
          reports: failedReports,
          total: failedForecasts + failedOptimizations + failedReports,
        },
        timestamp: new Date().toISOString(),
      },
    });
  } catch (error) {
    next(Object.assign(error, { status: 503, code: 'SYSTEM_CHECK_FAILED', message: 'System health check failed' }));
  }
});
