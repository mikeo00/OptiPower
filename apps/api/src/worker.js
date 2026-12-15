import { logger } from './lib/logger.js';
import { prisma } from './lib/prisma.js';
import { QUEUES, startRabbitConsumer } from './lib/jobQueue.js';
import { executeForecastRun } from './services/forecastingEngine.js';
import { executeOptimizationRun } from './services/optimizationEngine.js';
import { executeReportJob } from './services/reportService.js';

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

  async function shutdown(signal) {
    logger.info({ signal }, 'Shutting down worker');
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
