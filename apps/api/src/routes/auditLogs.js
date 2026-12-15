import { Router } from 'express';
import { asyncHandler } from '../lib/http.js';
import { prisma } from '../lib/prisma.js';
import { requireAuth, requireOrganization, requireRole } from '../middleware/auth.js';

export const auditLogsRouter = Router();

auditLogsRouter.use(requireAuth, requireOrganization);

auditLogsRouter.get(
  '/',
  requireRole('OWNER', 'MANAGER', 'SUPPORT'),
  asyncHandler(async (req, res) => {
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 40));
    const logs = await prisma.auditLog.findMany({
      where: { organizationId: req.tenant.organizationId },
      include: { user: { select: { id: true, fullName: true, email: true } } },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
    res.json({ success: true, data: { logs } });
  })
);
