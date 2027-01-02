import { app } from './app.js';
import { env } from './config/env.js';
import { subscribeToEvents } from './lib/jobQueue.js';
import { logger } from './lib/logger.js';
import { prisma } from './lib/prisma.js';
import { attachRealtime, broadcastOrgEvent } from './lib/realtime.js';
import { startScheduledTasks } from './services/jobs.js';

const server = app.listen(env.API_PORT, () => logger.info({ port: env.API_PORT }, 'API listening'));
const io = attachRealtime(server, app);
// Without RabbitMQ there is no separate worker, so the API runs the scheduled tasks itself.
const stopTasks = env.RABBITMQ_URL ? null : startScheduledTasks({ app });
const stopEvents = env.RABBITMQ_URL ? subscribeToEvents(({ organizationId, eventName, payload }) => broadcastOrgEvent(app, organizationId, eventName, payload)) : null;

async function shutdown(signal) {
  logger.info({ signal }, 'Shutting down');
  await stopTasks?.();
  stopEvents?.();
  io.close();
  server.close(async () => {
    await prisma.$disconnect();
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
