import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, httpError } from '../lib/http.js';
import { prisma } from '../lib/prisma.js';
import { broadcastOrgEvent } from '../lib/realtime.js';
import { requireAuth, requireCsrf, requireOrganization, requireRole } from '../middleware/auth.js';
import { createAlert } from '../services/alertService.js';
import { recordAuditLog } from '../services/auditService.js';

export const alertsRouter = Router();

const ALERT_CATEGORIES = [
  'HIGH_CONSUMPTION',
  'UNUSUAL_DEMAND',
  'POWER_OUTAGE',
  'EQUIPMENT_FAILURE',
  'BATTERY_LOW_CHARGE',
  'GENERATOR_PROBLEM',
  'SENSOR_DISCONNECTION',
  'FORECASTED_PEAK_DEMAND',
  'OPTIMIZATION_RECOMMENDATION',
  'BILLING',
];

const createAlertSchema = z.object({
  facilityId: z.string().min(1).nullable().optional(),
  assetId: z.string().min(1).nullable().optional(),
  category: z.enum(ALERT_CATEGORIES),
  severity: z.enum(['INFO', 'WARNING', 'CRITICAL']).default('WARNING'),
  title: z.string().trim().min(3).max(160),
  message: z.string().trim().min(3).max(1000),
  emailRecipient: z.string().email().nullable().optional(),
});

alertsRouter.use(requireAuth, requireOrganization);

alertsRouter.get(
  '/',
  requireRole('OWNER', 'MANAGER', 'ANALYST', 'TECHNICIAN', 'SUPPORT'),
  asyncHandler(async (req, res) => {
    const status =
      req.query.status === 'OPEN' ||
      req.query.status === 'ACKNOWLEDGED' ||
      req.query.status === 'RESOLVED'
        ? req.query.status
        : undefined;
    const severity =
      req.query.severity === 'INFO' ||
      req.query.severity === 'WARNING' ||
      req.query.severity === 'CRITICAL'
        ? req.query.severity
        : undefined;
    const category = ALERT_CATEGORIES.includes(String(req.query.category))
      ? String(req.query.category)
      : undefined;
    const facilityId =
      typeof req.query.facilityId === 'string' && req.query.facilityId !== 'all'
        ? req.query.facilityId
        : undefined;
    const unreadOnly = req.query.unreadOnly === 'true';
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));

    const where = {
      organizationId: req.tenant.organizationId,
      ...(status ? { status } : {}),
      ...(severity ? { severity } : {}),
      ...(category ? { category } : {}),
      ...(facilityId ? { facilityId } : {}),
      ...(unreadOnly ? { isRead: false } : {}),
    };

    const [alerts, unreadCount, facilities, assets] = await Promise.all([
      prisma.alert.findMany({
        where,
        include: {
          facility: { select: { id: true, name: true, providerId: true, providerConnectionStatus: true, provider: { select: { id: true, name: true } } } },
          asset: { select: { id: true, name: true, assetType: true } },
          acknowledgedBy: { select: { id: true, fullName: true } },
          resolvedBy: { select: { id: true, fullName: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: limit,
      }),
      prisma.alert.count({
        where: { organizationId: req.tenant.organizationId, isRead: false },
      }),
      prisma.facility.findMany({
        where: { organizationId: req.tenant.organizationId },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }),
      prisma.energyAsset.findMany({
        where: { organizationId: req.tenant.organizationId },
        select: { id: true, name: true, facilityId: true, assetType: true },
        orderBy: { name: 'asc' },
      }),
    ]);

    res.json({
      success: true,
      data: { alerts, unreadCount, facilities, assets, categories: ALERT_CATEGORIES },
    });
  })
);

alertsRouter.post(
  '/',
  requireCsrf,
  requireRole('OWNER', 'MANAGER', 'TECHNICIAN'),
  asyncHandler(async (req, res) => {
    const parsed = createAlertSchema.safeParse(req.body);
    if (!parsed.success) {
      throw httpError(400, 'INVALID_ALERT', parsed.error.issues[0]?.message || 'Provide valid alert details');
    }

    if (parsed.data.facilityId) {
      const facility = await prisma.facility.findFirst({
        where: { id: parsed.data.facilityId, organizationId: req.tenant.organizationId },
        select: { id: true },
      });
      if (!facility) throw httpError(404, 'FACILITY_NOT_FOUND', 'Facility not found');
    }

    if (parsed.data.assetId) {
      const asset = await prisma.energyAsset.findFirst({
        where: { id: parsed.data.assetId, organizationId: req.tenant.organizationId },
        select: { id: true },
      });
      if (!asset) throw httpError(404, 'ASSET_NOT_FOUND', 'Asset not found');
    }

    const alert = await createAlert({
      organizationId: req.tenant.organizationId,
      facilityId: parsed.data.facilityId ?? null,
      assetId: parsed.data.assetId ?? null,
      category: parsed.data.category,
      severity: parsed.data.severity,
      title: parsed.data.title,
      message: parsed.data.message,
      emailRecipient: parsed.data.emailRecipient ?? null,
      createdById: req.auth.userId,
      app: req.app,
    });

    res.status(201).json({ success: true, data: { alert } });
  })
);

alertsRouter.patch(
  '/:alertId/read',
  requireCsrf,
  requireRole('OWNER', 'MANAGER', 'ANALYST', 'TECHNICIAN', 'SUPPORT'),
  asyncHandler(async (req, res) => {
    const existing = await prisma.alert.findFirst({
      where: { id: req.params.alertId, organizationId: req.tenant.organizationId },
    });
    if (!existing) throw httpError(404, 'ALERT_NOT_FOUND', 'Alert not found');

    const alert = await prisma.alert.update({
      where: { id: existing.id },
      data: { isRead: true, readAt: existing.readAt ?? new Date() },
      include: {
        facility: { select: { id: true, name: true } },
        asset: { select: { id: true, name: true, assetType: true } },
      },
    });
    broadcastOrgEvent(req.app, req.tenant.organizationId, 'alert:updated', alert);
    await recordAuditLog({
      organizationId: req.tenant.organizationId,
      userId: req.auth.userId,
      action: 'ALERT_READ',
      resourceType: 'Alert',
      resourceId: alert.id,
      req,
    });
    res.json({ success: true, data: { alert } });
  })
);

alertsRouter.post(
  '/mark-all-read',
  requireCsrf,
  requireRole('OWNER', 'MANAGER', 'ANALYST', 'TECHNICIAN', 'SUPPORT'),
  asyncHandler(async (req, res) => {
    const result = await prisma.alert.updateMany({
      where: { organizationId: req.tenant.organizationId, isRead: false },
      data: { isRead: true, readAt: new Date() },
    });
    broadcastOrgEvent(req.app, req.tenant.organizationId, 'alert:updated', { allRead: true });
    res.json({ success: true, data: { updatedCount: result.count } });
  })
);

alertsRouter.patch(
  '/:alertId/acknowledge',
  requireCsrf,
  requireRole('OWNER', 'MANAGER', 'TECHNICIAN', 'SUPPORT'),
  asyncHandler(async (req, res) => {
    const existing = await prisma.alert.findFirst({
      where: { id: req.params.alertId, organizationId: req.tenant.organizationId },
    });
    if (!existing) throw httpError(404, 'ALERT_NOT_FOUND', 'Alert not found');
    if (existing.status === 'RESOLVED') throw httpError(409, 'ALERT_RESOLVED', 'This alert is already resolved');

    const alert = await prisma.alert.update({
      where: { id: existing.id },
      data: {
        status: 'ACKNOWLEDGED',
        isRead: true,
        readAt: existing.readAt ?? new Date(),
        acknowledgedById: req.auth.userId,
        acknowledgedAt: new Date(),
      },
      include: {
        facility: { select: { id: true, name: true } },
        asset: { select: { id: true, name: true, assetType: true } },
        acknowledgedBy: { select: { id: true, fullName: true } },
      },
    });
    broadcastOrgEvent(req.app, req.tenant.organizationId, 'alert:updated', alert);
    await recordAuditLog({
      organizationId: req.tenant.organizationId,
      userId: req.auth.userId,
      action: 'ALERT_ACKNOWLEDGED',
      resourceType: 'Alert',
      resourceId: alert.id,
      req,
    });
    res.json({ success: true, data: { alert } });
  })
);

alertsRouter.patch(
  '/:alertId/resolve',
  requireCsrf,
  requireRole('OWNER', 'MANAGER', 'TECHNICIAN'),
  asyncHandler(async (req, res) => {
    const existing = await prisma.alert.findFirst({
      where: { id: req.params.alertId, organizationId: req.tenant.organizationId },
    });
    if (!existing) throw httpError(404, 'ALERT_NOT_FOUND', 'Alert not found');
    if (existing.metadata?.invoiceId && existing.status !== 'RESOLVED') {
      throw httpError(409, 'PAYMENT_REQUIRED', 'Pay this monthly check to close the alert');
    }

    const alert = await prisma.alert.update({
      where: { id: existing.id },
      data: {
        status: 'RESOLVED',
        isRead: true,
        readAt: existing.readAt ?? new Date(),
        resolvedById: req.auth.userId,
        resolvedAt: new Date(),
      },
      include: {
        facility: { select: { id: true, name: true } },
        asset: { select: { id: true, name: true, assetType: true } },
        resolvedBy: { select: { id: true, fullName: true } },
      },
    });
    broadcastOrgEvent(req.app, req.tenant.organizationId, 'alert:updated', alert);
    await recordAuditLog({
      organizationId: req.tenant.organizationId,
      userId: req.auth.userId,
      action: 'ALERT_RESOLVED',
      resourceType: 'Alert',
      resourceId: alert.id,
      req,
    });
    res.json({ success: true, data: { alert } });
  })
);
