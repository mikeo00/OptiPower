import { logger } from './lib/logger.js';
import { prisma } from './lib/prisma.js';
import { enqueueJob, QUEUES, startRabbitConsumer } from './lib/jobQueue.js';
import { executeForecastRun } from './services/forecastingEngine.js';
import { executeOptimizationRun } from './services/optimizationEngine.js';
import { executeReportJob } from './services/reportService.js';
import { runFacilityMeterSimulation } from './services/facilityMeterSimulation.js';

async function main() {
  logger.info('Starting OptiPower background worker');

  const forecastingConsumer = await startRabbitConsumer(QUEUES.FORECASTING, async (payload) => {
    logger.info({ forecastRunId: payload.forecastRunId }, 'Processing forecast job');
    await executeForecastRun(payload.forecastRunId);
  });

  const optimizationConsumer = await startRabbitConsumer(QUEUES.OPTIMIZATION, async (payload) => {
    logger.info({ optimizationRunId: payload.optimizationRunId }, 'Processing optimization job');
    await executeOptimizationRun(payload.optimizationRunId);
  });

  const reportConsumer = await startRabbitConsumer(QUEUES.REPORTS, async (payload) => {
    logger.info({ reportId: payload.reportId }, 'Processing report job');
    await executeReportJob(payload.reportId);
  });

  async function runDueSchedules() {
    const now = new Date();
    const due = await prisma.reportSchedule.findMany({ where: { isActive: true, nextRunAt: { lte: now } }, take: 50 });
    for (const schedule of due) {
      const nextRunAt = new Date(now);
      const lookbackDays = schedule.frequency === 'DAILY' ? 1 : schedule.frequency === 'MONTHLY' ? 30 : 7;
      if (schedule.frequency === 'DAILY') nextRunAt.setUTCDate(nextRunAt.getUTCDate() + 1);
      else if (schedule.frequency === 'MONTHLY') nextRunAt.setUTCMonth(nextRunAt.getUTCMonth() + 1);
      else nextRunAt.setUTCDate(nextRunAt.getUTCDate() + 7);
      const claimed = await prisma.reportSchedule.updateMany({
        where: { id: schedule.id, isActive: true, nextRunAt: { lte: now } },
        data: { lastRunAt: now, nextRunAt },
      });
      if (!claimed.count) continue;
      try {
        const report = await prisma.report.create({ data: {
          organizationId: schedule.organizationId,
          facilityId: schedule.facilityId,
          createdAt: now,
          requestedById: schedule.createdById,
          title: `${schedule.name} (Scheduled)`,
          reportType: schedule.reportType,
          status: 'QUEUED',
          startDate: new Date(now.getTime() - lookbackDays * 86400000),
          endDate: now,
        } });
        await enqueueJob(QUEUES.REPORTS, { reportId: report.id });
      } catch (err) {
        logger.error({ err, scheduleId: schedule.id }, 'Scheduled report could not be queued');
        await prisma.reportSchedule.updateMany({
          where: { id: schedule.id, nextRunAt },
          data: { nextRunAt: schedule.nextRunAt, lastRunAt: schedule.lastRunAt },
        }).catch((rollbackError) => logger.error({ rollbackError, scheduleId: schedule.id }, 'Scheduled report retry state could not be restored'));
      }
    }
  }
  await runDueSchedules();
  const scheduleTimer = globalThis.setInterval(() => runDueSchedules().catch((err) => logger.error({ err }, 'Scheduled report scan failed')), 30_000);

  let meterSimulationRunning = false;
  async function runMeterSimulation() {
    if (meterSimulationRunning) return;
    meterSimulationRunning = true;
    try {
      const result = await runFacilityMeterSimulation();
      if (result.created) logger.info(result, 'Created modeled facility meter samples');
    } catch (err) {
      logger.error({ err }, 'Modeled facility meter sampling failed');
    } finally {
      meterSimulationRunning = false;
    }
  }
  await runMeterSimulation();
  const meterSimulationTimer = globalThis.setInterval(runMeterSimulation, 60_000);

  async function shutdown(signal) {
    logger.info({ signal }, 'Shutting down worker');
    globalThis.clearInterval(scheduleTimer);
    globalThis.clearInterval(meterSimulationTimer);
    await forecastingConsumer.channel.close().catch(() => {});
    await forecastingConsumer.conn.close().catch(() => {});
    await optimizationConsumer.channel.close().catch(() => {});
    await optimizationConsumer.conn.close().catch(() => {});
    await reportConsumer.channel.close().catch(() => {});
    await reportConsumer.conn.close().catch(() => {});
    await prisma.$disconnect();
    process.exit(0);
  }

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  logger.error({ err }, 'Worker failed to start');
  process.exit(1);
});
