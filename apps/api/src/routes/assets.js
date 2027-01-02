import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, httpError } from '../lib/http.js';
import { prisma } from '../lib/prisma.js';
import { requireAuth, requireCsrf, requireOrganization, requireRole } from '../middleware/auth.js';
import { createAlert } from '../services/alertService.js';
import { recordAuditLog } from '../services/auditService.js';

export const assetsRouter = Router();

const ASSET_TYPES = [
  'EQUIPMENT_LOAD',
  'GRID_CONNECTION',
  'SOLAR_PANELS',
  'BATTERY_STORAGE',
  'DIESEL_GENERATOR',
  'NATURAL_GAS_GENERATOR',
  'ENERGY_METER',
  'SMART_SENSOR',
  'MAIN_DISTRIBUTION',
];

const ASSET_STATUSES = ['ONLINE', 'OFFLINE', 'WARNING', 'FAULT', 'STANDBY'];

const assetBaseSchema = z.object({
  facilityId: z.string().min(1),
  name: z.string().trim().min(2).max(120),
  assetType: z.enum(ASSET_TYPES),
  status: z.enum(ASSET_STATUSES).optional(),
  capacityKw: z.coerce.number().nonnegative().max(1_000_000).optional(),
  panelCount: z.coerce.number().int().positive().max(100_000).optional(),
  panelRatingKw: z.coerce.number().refine((value) => [0.55, 0.61, 0.73].includes(value)).optional(),
  currentPowerKw: z.coerce.number().min(-1_000_000).max(1_000_000).optional(),
  batteryChargePct: z.coerce.number().min(0).max(100).nullable().optional(),
  metadata: z.record(z.any()).nullable().optional(),
});

// Assets a what-if test uses instead of the saved ones. They are never stored as inventory.
export const simulatedAssetsSchema = z.array(
  assetBaseSchema.omit({ facilityId: true, panelCount: true, panelRatingKw: true }).required({ status: true, capacityKw: true })
).max(100);

const assetBodySchema = assetBaseSchema.refine((data) => data.assetType !== 'SOLAR_PANELS' || (data.panelCount != null && data.panelRatingKw != null), {
  message: 'Solar panels need a panel count and module rating',
  path: ['panelCount'],
});

const diagramSchema = z.object({
  nodes: z.array(
    z.object({
      id: z.string().min(1),
      type: z.string().optional(),
      position: z.object({ x: z.number(), y: z.number() }),
      data: z.record(z.any()),
    })
  ),
  edges: z.array(
    z.object({
      id: z.string().min(1),
      source: z.string().min(1),
      target: z.string().min(1),
      type: z.string().optional(),
      animated: z.boolean().optional(),
      label: z.string().optional(),
      data: z.record(z.any()).optional(),
    })
  ),
});

const recordAsset = (req, action, resourceId) => recordAuditLog({ organizationId: req.tenant.organizationId, userId: req.auth.userId, action, resourceType: 'EnergyAsset', resourceId, req });

assetsRouter.use(requireAuth, requireOrganization);

assetsRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const { facilityId, type, status } = req.query;
    const where = {
      organizationId: req.tenant.organizationId,
      ...(facilityId && facilityId !== 'all' ? { facilityId: String(facilityId) } : {}),
      ...(type && ASSET_TYPES.includes(String(type)) ? { assetType: String(type) } : {}),
      ...(status && ASSET_STATUSES.includes(String(status)) ? { status: String(status) } : {}),
    };

    const assets = await prisma.energyAsset.findMany({
      where,
      include: { facility: { select: { id: true, name: true } } },
      orderBy: { createdAt: 'desc' },
    });

    res.json({ success: true, data: { assets } });
  })
);

assetsRouter.post(
  '/',
  requireCsrf,
  requireRole('OWNER', 'MANAGER', 'TECHNICIAN'),
  asyncHandler(async (req, res) => {
    const parsed = assetBodySchema.safeParse(req.body);
    if (!parsed.success) throw httpError(400, 'INVALID_ASSET', 'Provide valid energy asset details');

    const facility = await prisma.facility.findFirst({
      where: { id: parsed.data.facilityId, organizationId: req.tenant.organizationId },
      select: { id: true },
    });
    if (!facility) throw httpError(404, 'FACILITY_NOT_FOUND', 'Facility not found in this organization');

    const asset = await prisma.energyAsset.create({
      data: {
        organizationId: req.tenant.organizationId,
        ...Object.fromEntries(Object.entries(parsed.data).filter(([key]) => !['panelCount', 'panelRatingKw'].includes(key))),
        ...(parsed.data.assetType === 'SOLAR_PANELS' ? {
          capacityKw: parsed.data.panelCount * parsed.data.panelRatingKw,
          metadata: { ...(parsed.data.metadata ?? {}), panelCount: parsed.data.panelCount, panelRatingKw: parsed.data.panelRatingKw },
        } : {}),
        batteryChargePct:
          parsed.data.assetType === 'BATTERY_STORAGE'
            ? parsed.data.batteryChargePct ?? 75
            : null,
      },
      include: { facility: { select: { id: true, name: true } } },
    });

    await recordAsset(req, 'ASSET_ADDED', asset.id);
    res.status(201).json({ success: true, data: { asset } });
  })
);

assetsRouter.get(
  '/diagrams/:facilityId',
  asyncHandler(async (req, res) => {
    const facility = await prisma.facility.findFirst({
      where: { id: req.params.facilityId, organizationId: req.tenant.organizationId },
      select: { id: true, name: true },
    });
    if (!facility) throw httpError(404, 'FACILITY_NOT_FOUND', 'Facility not found');

    const [diagram, assets] = await Promise.all([
      prisma.energyDiagram.findUnique({ where: { facilityId: facility.id } }),
      prisma.energyAsset.findMany({
        where: { facilityId: facility.id, organizationId: req.tenant.organizationId },
        orderBy: { createdAt: 'asc' },
      }),
    ]);

    res.json({
      success: true,
      data: {
        facility,
        diagram: diagram ? { nodes: diagram.nodes, edges: diagram.edges, updatedAt: diagram.updatedAt } : null,
        assets,
      },
    });
  })
);

assetsRouter.put(
  '/diagrams/:facilityId',
  requireCsrf,
  requireRole('OWNER', 'MANAGER', 'TECHNICIAN'),
  asyncHandler(async (req, res) => {
    const parsed = diagramSchema.safeParse(req.body);
    if (!parsed.success) throw httpError(400, 'INVALID_DIAGRAM', 'Invalid energy diagram payload');

    const facility = await prisma.facility.findFirst({
      where: { id: req.params.facilityId, organizationId: req.tenant.organizationId },
      select: { id: true },
    });
    if (!facility) throw httpError(404, 'FACILITY_NOT_FOUND', 'Facility not found');

    const facilityAssets = await prisma.energyAsset.findMany({
      where: { facilityId: facility.id, organizationId: req.tenant.organizationId },
      select: { id: true },
    });
    const assetIds = new Set(facilityAssets.map((asset) => asset.id));
    const nodeIds = new Set(parsed.data.nodes.map((node) => node.id));
    if (parsed.data.nodes.some((node) => (
      !assetIds.has(node.id) && !(node.data?.diagramOnly === true && /^(diagram|node)-/.test(node.id))
    ))) {
      throw httpError(400, 'INVALID_DIAGRAM_ASSET', 'Diagram items must be facility inventory records or map-only components');
    }
    if (parsed.data.edges.some((edge) => !nodeIds.has(edge.source) || !nodeIds.has(edge.target))) {
      throw httpError(400, 'INVALID_DIAGRAM_EDGE', 'Diagram connections must link items on this facility map');
    }

    const saved = await prisma.energyDiagram.upsert({
      where: { facilityId: facility.id },
      update: { nodes: parsed.data.nodes, edges: parsed.data.edges },
      create: {
        organizationId: req.tenant.organizationId,
        facilityId: facility.id,
        nodes: parsed.data.nodes,
        edges: parsed.data.edges,
      },
    });

    res.json({
      success: true,
      data: {
        diagram: { nodes: saved.nodes, edges: saved.edges, updatedAt: saved.updatedAt },
      },
    });
  })
);

assetsRouter.get(
  '/:assetId',
  asyncHandler(async (req, res) => {
    const asset = await prisma.energyAsset.findFirst({
      where: { id: req.params.assetId, organizationId: req.tenant.organizationId },
      include: { facility: { select: { id: true, name: true } } },
    });
    if (!asset) throw httpError(404, 'ASSET_NOT_FOUND', 'Energy asset not found');

    const measurements = await prisma.energyMeasurement.findMany({
      where: { organizationId: req.tenant.organizationId, assetId: asset.id, dataSource: { not: 'SIMULATED' } },
      orderBy: { recordedAt: 'desc' },
      take: 48,
    });

    res.json({
      success: true,
      data: {
        asset,
        history: measurements.reverse().map((measurement) => ({
          label: measurement.recordedAt.toISOString(),
          powerKw: measurement.powerDemandKw,
          capacityKw: asset.capacityKw,
          consumptionKwh: measurement.consumptionKwh,
        })),
      },
    });
  })
);

assetsRouter.patch(
  '/:assetId',
  requireCsrf,
  requireRole('OWNER', 'MANAGER', 'TECHNICIAN'),
  asyncHandler(async (req, res) => {
    const parsed = assetBaseSchema.partial().safeParse(req.body);
    if (!parsed.success) throw httpError(400, 'INVALID_ASSET', 'Provide valid asset update fields');

    const existing = await prisma.energyAsset.findFirst({
      where: { id: req.params.assetId, organizationId: req.tenant.organizationId },
      select: { id: true, assetType: true, status: true, metadata: true, capacityKw: true },
    });
    if (!existing) throw httpError(404, 'ASSET_NOT_FOUND', 'Energy asset not found');

    if (parsed.data.facilityId) {
      const targetFacility = await prisma.facility.findFirst({
        where: { id: parsed.data.facilityId, organizationId: req.tenant.organizationId },
        select: { id: true },
      });
      if (!targetFacility) throw httpError(404, 'FACILITY_NOT_FOUND', 'Target facility not found');
    }

    const updateData = Object.fromEntries(Object.entries(parsed.data).filter(([key]) => !['panelCount', 'panelRatingKw'].includes(key)));
    const updatedType = parsed.data.assetType ?? existing.assetType;
    if (updatedType === 'SOLAR_PANELS') {
      const panelCount = parsed.data.panelCount ?? existing.metadata?.panelCount;
      const panelRatingKw = parsed.data.panelRatingKw ?? existing.metadata?.panelRatingKw;
      if (!(Number(panelCount) > 0) || ![0.55, 0.61, 0.73].includes(Number(panelRatingKw))) {
        throw httpError(400, 'SOLAR_CONFIGURATION_REQUIRED', 'Enter the number of panels and select a supported panel rating');
      }
      updateData.capacityKw = Number(panelCount) * Number(panelRatingKw);
      updateData.metadata = { ...(parsed.data.metadata ?? existing.metadata ?? {}), panelCount: Number(panelCount), panelRatingKw: Number(panelRatingKw) };
    }

    const asset = await prisma.energyAsset.update({
      where: { id: existing.id },
      data: updateData,
      include: { facility: { select: { id: true, name: true } } },
    });

    if (parsed.data.status === 'FAULT' && existing.status !== 'FAULT') {
      await createAlert({
        organizationId: req.tenant.organizationId,
        facilityId: asset.facilityId,
        assetId: asset.id,
        category: 'EQUIPMENT_FAILURE',
        severity: 'CRITICAL',
        title: `${asset.name} marked as faulty`,
        message: 'A technician or manager marked this asset as faulty. Check it before relying on it for power.',
        createdById: req.auth.userId,
        app: req.app,
      });
    }

    await recordAsset(req, 'ASSET_UPDATED', asset.id);
    res.json({ success: true, data: { asset } });
  })
);

assetsRouter.delete(
  '/:assetId',
  requireCsrf,
  requireRole('OWNER', 'MANAGER'),
  asyncHandler(async (req, res) => {
    const existing = await prisma.energyAsset.findFirst({
      where: { id: req.params.assetId, organizationId: req.tenant.organizationId },
      select: { id: true },
    });
    if (!existing) throw httpError(404, 'ASSET_NOT_FOUND', 'Energy asset not found');

    await prisma.energyAsset.delete({ where: { id: existing.id } });
    await recordAsset(req, 'ASSET_REMOVED', existing.id);
    res.json({ success: true, data: { deletedId: existing.id } });
  })
);
