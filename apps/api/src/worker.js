import { env } from './config/env.js';
import { openEventPublisher, startRabbitConsumers } from './lib/jobQueue.js';
import { logger } from './lib/logger.js';
import { prisma } from './lib/prisma.js';
import { relayOrgEvents } from './lib/realtime.js';
import { JOB_HANDLERS, startScheduledTasks } from './services/jobs.js';

async function main() {
  logger.info({ rabbitmq: Boolean(env.RABBITMQ_URL) }, 'Starting OptiPower background worker');
  const connection = env.RABBITMQ_URL ? await startRabbitConsumers(JOB_HANDLERS) : null;
  if (connection) relayOrgEvents(await openEventPublisher(connection));
  const stopTasks = startScheduledTasks();
  let stopping = false;

  async function shutdown(signal) {
    if (stopping) return;
    stopping = true;
    logger.info({ signal }, 'Shutting down worker');
    await stopTasks();
    await connection?.close().catch(() => {});
    await prisma.$disconnect();
    process.exit(0);
  }

  // Exit so the host restarts the worker; without a connection it would sit idle.
  connection?.on('close', () => {
    if (stopping) return;
    logger.error('RabbitMQ connection closed');
    process.exit(1);
  });
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  logger.error({ err }, 'Worker failed to start');
  process.exit(1);
});
