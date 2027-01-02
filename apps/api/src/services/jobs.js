import { env } from '../config/env.js';
import { enqueueJob, QUEUES } from '../lib/jobQueue.js';
import { captureException } from '../lib/errorTracker.js';
import { logger } from '../lib/logger.js';
import { prisma } from '../lib/prisma.js';
import { issueMonthlyInvoices } from './billing.js';
import { runFacilityMeterSimulation } from './facilityMeterSimulation.js';
import { executeForecastRun } from './forecastingEngine.js';
import { executeOptimizationRun } from './optimizationEngine.js';
import { executeReportJob } from './reportService.js';
import { nextReportRunAt, reportPeriodStart } from './reportSchedule.js';

export const JOB_HANDLERS = {
  [QUEUES.FORECASTING]: ({ forecastRunId }, context) => executeForecastRun(forecastRunId, context),
  [QUEUES.OPTIMIZATION]: ({ optimizationRunId }, context) => executeOptimizationRun(optimizationRunId, context),
  [QUEUES.REPORTS]: ({ reportId, recipientEmail }, context) => executeReportJob(reportId, { ...context, recipientEmail }),
};

async function runDueSchedules(app) {
  const now = new Date();
  const due = await prisma.reportSchedule.findMany({ where: { isActive: true, nextRunAt: { lte: now } }, take: 50 });
  for (const schedule of due) {
    // Only the process that moves nextRunAt creates the report.
    const claimed = await prisma.reportSchedule.updateMany({
      where: { id: schedule.id, isActive: true, nextRunAt: schedule.nextRunAt },
      data: { lastRunAt: now, nextRunAt: nextReportRunAt(schedule.frequency, now) },
    });
    if (!claimed.count) continue;
    const report = await prisma.report.create({ data: {
      organizationId: schedule.organizationId,
      facilityId: schedule.facilityId,
      requestedById: schedule.createdById,
      title: `${schedule.name} (Scheduled)`,
      reportType: schedule.reportType,
      status: 'QUEUED',
      startDate: reportPeriodStart(schedule.frequency, now),
      endDate: now,
    } });
    await enqueueJob(QUEUES.REPORTS, { reportId: report.id, recipientEmail: schedule.recipientEmail }, { app });
  }
}

// Jobs that were running when the process stopped never finish, so they are reported as failed.
async function failInterruptedJobs() {
  const interrupted = {
    where: { status: { in: ['QUEUED', 'RUNNING'] }, createdAt: { lt: new Date(Date.now() - 3600_000) } },
    data: { status: 'FAILED', errorMessage: 'The job was interrupted. Run it again.', completedAt: new Date() },
  };
  await Promise.all([
    prisma.forecastRun.updateMany(interrupted),
    prisma.optimizationRun.updateMany(interrupted),
    prisma.report.updateMany(interrupted),
  ]);
}

// Estimates only: readings from real meters are never deleted.
export async function deleteOldSamples(now = new Date()) {
  const { count } = await prisma.energyMeasurement.deleteMany({ where: {
    dataSource: { in: ['MODELLED', 'SIMULATED'] },
    recordedAt: { lt: new Date(now.getTime() - env.MODELLED_RETENTION_DAYS * 86400_000) },
  } });
  if (count) logger.info({ count }, 'Deleted old modelled samples');
}

function every(milliseconds, name, task) {
  let running = null;
  let failing = false;
  const tick = () => {
    running ??= task()
      .then(() => { failing = false; })
      .catch((err) => {
        // Only the first failure in a row is reported, so an outage does not use up the monthly allowance.
        if (failing) logger.error({ err }, `${name} failed`);
        else captureException(err, { task: name }, `${name} failed`);
        failing = true;
      })
      .finally(() => { running = null; });
  };
  tick();
  const timer = globalThis.setInterval(tick, milliseconds);
  return async () => {
    globalThis.clearInterval(timer);
    await running;
  };
}

// Scheduled reports and modelled samples. Runs in the worker, or in the API when there is no worker.
export function startScheduledTasks({ app = null } = {}) {
  failInterruptedJobs().catch((err) => logger.error({ err }, 'Interrupted jobs could not be closed'));
  const stops = [
    every(60_000, 'Scheduled report scan', () => runDueSchedules(app)),
    every(3600_000, 'Monthly checks', () => issueMonthlyInvoices({ app })),
    every(86400_000, 'Old sample cleanup', () => deleteOldSamples()),
    every(60_000, 'Modelled facility sampling', async () => {
      const result = await runFacilityMeterSimulation({ app });
      if (result.created) logger.info(result, 'Created modelled facility samples');
    }),
  ];
  return () => Promise.all(stops.map((stop) => stop()));
}
