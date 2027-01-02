import { Server } from 'socket.io';
import { env } from '../config/env.js';
import { accessCookieName } from './authCookies.js';
import { logger } from './logger.js';
import { prisma } from './prisma.js';
import { verifyAccessToken } from './tokens.js';

function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return out;
}

export function attachRealtime(server, app) {
  const io = new Server(server, {
    cors: { origin: env.WEB_ORIGIN, credentials: true },
  });

  io.use(async (socket, next) => {
    try {
      const cookies = parseCookies(socket.handshake.headers.cookie);
      const token = socket.handshake.auth?.token || cookies[accessCookieName];
      const claims = token ? verifyAccessToken(token) : null;
      if (!claims) return next(new Error('UNAUTHENTICATED'));

      const session = await prisma.session.findFirst({
        where: {
          id: claims.sid,
          userId: claims.sub,
          revokedAt: null,
          expiresAt: { gt: new Date() },
        },
        select: { activeOrganizationId: true, userId: true },
      });
      if (!session?.activeOrganizationId) return next(new Error('NO_ORGANIZATION'));

      socket.data.userId = session.userId;
      socket.data.organizationId = session.activeOrganizationId;
      return next();
    } catch {
      return next(new Error('AUTH_FAILED'));
    }
  });

  io.on('connection', (socket) => {
    const orgRoom = `org:${socket.data.organizationId}`;
    socket.join(orgRoom);
    logger.debug({ userId: socket.data.userId, orgRoom }, 'Socket connected');
    socket.emit('realtime:ready', { organizationId: socket.data.organizationId });
  });

  app.set('io', io);
  return io;
}

export function broadcastMeasurement(app, organizationId, measurement) {
  const io = app.get('io');
  if (!io) return;
  const room = `org:${organizationId}`;
  io.to(room).emit('measurement:new', measurement);
  if (measurement.isAnomaly) {
    io.to(room).emit('alert:anomaly', {
      id: measurement.id,
      facilityId: measurement.facilityId,
      reason: measurement.anomalyReason,
      powerDemandKw: measurement.powerDemandKw,
      recordedAt: measurement.recordedAt,
    });
  }
}

let relay = null;
/** The worker has no browser connections, so it passes its events to the API. */
export function relayOrgEvents(publish) {
  relay = publish;
}

export function broadcastOrgEvent(app, organizationId, eventName, payload) {
  const io = app?.get?.('io');
  if (io) io.to(`org:${organizationId}`).emit(eventName, payload);
  else relay?.({ organizationId, eventName, payload });
}
