import { app } from './app.js';
import { env } from './config/env.js';
import { logger } from './lib/logger.js';
import { prisma } from './lib/prisma.js';
import { attachRealtime } from './lib/realtime.js';

const server = app.listen(env.API_PORT, () => logger.info({ port: env.API_PORT }, 'API listening'));
const io = attachRealtime(server, app);

async function shutdown(signal) {
  logger.info({ signal }, 'Shutting down');
  io.close();
  server.close(async () => {
    await prisma.$disconnect();
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
