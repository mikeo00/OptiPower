import { logger } from '../lib/logger.js';
import { prisma } from '../lib/prisma.js';

export async function recordAuditLog({
  organizationId = null,
  userId = null,
  action,
  resourceType,
  resourceId = null,
  req = null,
  metadata = null,
}) {
  try {
    return await prisma.auditLog.create({
      data: {
        organizationId,
        userId,
        action,
        resourceType,
        resourceId,
        ipAddress: req?.ip ?? null,
        userAgent: req?.get?.('user-agent')?.slice(0, 200) ?? null,
        metadata,
      },
    });
  } catch (err) {
    logger.warn({ err, action, resourceType }, 'Failed to persist audit log');
    return null;
  }
}
