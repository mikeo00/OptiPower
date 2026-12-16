import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, httpError } from '../lib/http.js';
import { prisma } from '../lib/prisma.js';
import { requireAuth, requireCsrf, requireOrganization, requireRole } from '../middleware/auth.js';
import { createAlert } from '../services/alertService.js';

export const providersRouter = Router();

const reviewConnectionSchema = z.object({
  status: z.enum(['APPROVED', 'REJECTED']),
});

const createInvoiceSchema = z.object({
  facilityId: z.string().min(1),
  billingMonth: z.string().regex(/^\d{4}-\d{2}$/, 'Use YYYY-MM billing month format'),
  kwhUsed: z.coerce.number().positive().max(100_000_000),
  amountUsd: z.coerce.number().positive().max(100_000_000).optional(),
  note: z.string().trim().max(300).optional().default(''),
});

const providerNotifySchema = z.object({
  facilityId: z.string().min(1).default('all'),
  severity: z.enum(['INFO', 'WARNING', 'CRITICAL']).default('WARNING'),
  title: z.string().trim().min(3).max(160),
  message: z.string().trim().min(3).max(1000),
});

const tariffSchema = z.object({
  name: z.string().trim().min(2).max(100),
  offPeakRate: z.coerce.number().min(0.01).max(5),
  shoulderRate: z.coerce.number().min(0.01).max(5),
  peakRate: z.coerce.number().min(0.01).max(5),
  peakStartHour: z.coerce.number().int().min(0).max(23).default(16),
  peakEndHour: z.coerce.number().int().min(0).max(23).default(21),
  maxGridCapacityKw: z.coerce.number().positive().max(1_000_000).default(500),
  isDefault: z.boolean().optional().default(false),
});

providersRouter.use(requireAuth, requireOrganization);

// Public to any authenticated org: list available Electricity Provider companies & their tariff plans
providersRouter.get(
  '/',
  asyncHandler(async (_req, res) => {
    const providers = await prisma.organization.findMany({
      where: { kind: 'PROVIDER' },
      select: {
        id: true,
        name: true,
        category: true,
        tariffPlans: {
          orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
        },
      },
      orderBy: { name: 'asc' },
    });
    res.json({ success: true, data: { providers } });
  })
);

// Provider company dashboard: connected consumer facilities, aggregated demand, and tariff plans
providersRouter.get(
  '/dashboard',
  requireRole('OWNER', 'MANAGER', 'ANALYST', 'TECHNICIAN'),
  asyncHandler(async (req, res) => {
    const org = await prisma.organization.findUnique({
      where: { id: req.tenant.organizationId },
      select: { id: true, name: true, kind: true, category: true },
    });
    if (!org || org.kind !== 'PROVIDER') {
      throw httpError(403, 'NOT_A_PROVIDER', 'Switch to an Electricity Provider organization to view this dashboard');
    }

    const thirtyDaysAgo = new Date(Date.now() - 30 * 86400000);
    const [tariffPlans, connectedFacilities, invoices] = await Promise.all([
      prisma.providerTariffPlan.findMany({
        where: { organizationId: org.id },
        include: { _count: { select: { facilities: true } } },
        orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
      }),
      prisma.facility.findMany({
        where: { providerId: org.id },
        include: {
          organization: { select: { id: true, name: true, category: true } },
          providerTariffPlan: { select: { id: true, name: true, peakRate: true, shoulderRate: true, offPeakRate: true } },
          measurements: { where: { recordedAt: { gte: thirtyDaysAgo }, dataSource: { not: 'SIMULATED' } }, orderBy: { recordedAt: 'asc' }, take: 5000 },
        },
        orderBy: { name: 'asc' },
      }),
      prisma.providerInvoice.findMany({
        where: { providerId: org.id },
        include: {
          consumerOrganization: { select: { id: true, name: true } },
          facility: { select: { id: true, name: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: 40,
      }),
    ]);

    const mapFacilityRow = (f) => {
      const latest = f.measurements.at(-1);
      const currentLoadKw = latest ? Number(latest.gridImportKw || latest.powerDemandKw || 0) : null;
      const rate = f.providerTariffPlan?.shoulderRate ?? 0.15;
      const estimatedMonthlyKwh = f.measurements.length
        ? Math.round(f.measurements.reduce((sum, measurement) => sum + Number(measurement.consumptionKwh || 0), 0))
        : null;
      const estimatedMonthlyBillUsd = estimatedMonthlyKwh == null ? null : Math.round(estimatedMonthlyKwh * rate * 100) / 100;
      return {
        id: f.id,
        name: f.name,
        address: f.address,
        latitude: f.latitude,
        longitude: f.longitude,
        buildingAreaSqm: f.buildingAreaSqm,
        facilityType: f.facilityType,
        organizationName: f.organization.name,
        organizationCategory: f.organization.category,
        tariffPlanName: f.providerTariffPlan?.name ?? f.energyTariff,
        providerConnectionStatus: f.providerConnectionStatus,
        estimatedBaseLoadKw: f.estimatedBaseLoadKw,
        currentLoadKw: currentLoadKw == null ? null : Math.round(currentLoadKw * 100) / 100,
        estimatedMonthlyKwh,
        estimatedMonthlyBillUsd,
        monthlyUsageBasis: estimatedMonthlyKwh == null ? 'NO_RECENT_METER_DATA' : 'LAST_30_DAYS_METER_DATA',
        lastMeasuredAt: latest?.recordedAt ?? null,
      };
    };

    const allMapped = connectedFacilities.map(mapFacilityRow);
    const pendingRequests = allMapped.filter((f) => f.providerConnectionStatus === 'PENDING');
    const customers = allMapped.filter((f) => f.providerConnectionStatus === 'APPROVED');

    const measuredLoads = customers.map((c) => c.currentLoadKw).filter((value) => value != null);
    const totalGridLoadKw = measuredLoads.length ? Math.round(measuredLoads.reduce((sum, value) => sum + value, 0) * 100) / 100 : null;
    const totalContractedCapacityKw = tariffPlans.reduce((s, p) => s + p.maxGridCapacityKw * (p._count?.facilities || 0), 0);
    const totalBilledUsd = Math.round(invoices.reduce((s, inv) => s + inv.amountUsd, 0) * 100) / 100;
    const totalPaidUsd = Math.round(invoices.filter((i) => i.status === 'PAID').reduce((s, inv) => s + inv.amountUsd, 0) * 100) / 100;

    res.json({
      success: true,
      data: {
        provider: org,
        tariffPlans,
        pendingRequests,
        connectedFacilities: customers,
        invoices,
        summary: {
          pendingCount: pendingRequests.length,
          connectedCount: customers.length,
          totalGridLoadKw,
          totalContractedCapacityKw,
          totalBilledUsd,
          totalPaidUsd,
        },
      },
    });
  })
);

providersRouter.patch(
  '/connections/:facilityId',
  requireCsrf,
  requireRole('OWNER', 'MANAGER'),
  asyncHandler(async (req, res) => {
    const parsed = reviewConnectionSchema.safeParse(req.body);
    if (!parsed.success) {
      throw httpError(400, 'INVALID_DECISION', 'Provide APPROVED or REJECTED status');
    }

    const org = await prisma.organization.findUnique({
      where: { id: req.tenant.organizationId },
      select: { id: true, name: true, kind: true },
    });
    if (!org || org.kind !== 'PROVIDER') {
      throw httpError(403, 'NOT_A_PROVIDER', 'Only Electricity Provider organizations can review connection requests');
    }

    const facility = await prisma.facility.findFirst({
      where: { id: req.params.facilityId, providerId: org.id },
      include: { providerTariffPlan: true },
    });
    if (!facility) {
      throw httpError(404, 'CONNECTION_REQUEST_NOT_FOUND', 'Connection request not found for this provider');
    }

    const updateData = {
      providerConnectionStatus: parsed.data.status,
      providerReviewedAt: new Date(),
    };

    if (parsed.data.status === 'APPROVED' && facility.providerTariffPlan) {
      updateData.energyTariff = `${facility.providerTariffPlan.name} ($${facility.providerTariffPlan.shoulderRate}/kWh)`;
      updateData.gridConnection = `3-Phase 400V / ${facility.providerTariffPlan.maxGridCapacityKw} kW Provider Cap`;
    }

    const updated = await prisma.facility.update({
      where: { id: facility.id },
      data: updateData,
      include: {
        organization: { select: { id: true, name: true } },
        providerTariffPlan: true,
      },
    });

    await createAlert({
      organizationId: facility.organizationId,
      facilityId: facility.id,
      category: 'OPTIMIZATION_RECOMMENDATION',
      severity: parsed.data.status === 'APPROVED' ? 'INFO' : 'WARNING',
      title:
        parsed.data.status === 'APPROVED'
          ? `Grid provider ${org.name} approved ${facility.name}`
          : `Grid provider ${org.name} declined ${facility.name}`,
      message:
        parsed.data.status === 'APPROVED'
          ? `Your facility is now connected to ${org.name}${facility.providerTariffPlan ? ` on plan ${facility.providerTariffPlan.name}` : ''}.`
          : `Your connection request to ${org.name} was rejected. Choose another provider or contact support.`,
      createdById: req.auth.userId,
      app: req.app,
    });

    res.json({ success: true, data: { facility: updated } });
  })
);

providersRouter.post(
  '/tariffs',
  requireCsrf,
  requireRole('OWNER', 'MANAGER'),
  asyncHandler(async (req, res) => {
    const org = await prisma.organization.findUnique({
      where: { id: req.tenant.organizationId },
      select: { kind: true },
    });
    if (!org || org.kind !== 'PROVIDER') {
      throw httpError(403, 'NOT_A_PROVIDER', 'Only Electricity Provider organizations can create provider tariff plans');
    }

    const parsed = tariffSchema.safeParse(req.body);
    if (!parsed.success) {
      throw httpError(400, 'INVALID_TARIFF_PLAN', parsed.error.issues[0]?.message || 'Provide valid tariff plan parameters');
    }

    const plan = await prisma.providerTariffPlan.create({
      data: {
        organizationId: req.tenant.organizationId,
        ...parsed.data,
      },
    });

    res.status(201).json({ success: true, data: { tariffPlan: plan } });
  })
);

providersRouter.delete(
  '/tariffs/:planId',
  requireCsrf,
  requireRole('OWNER'),
  asyncHandler(async (req, res) => {
    const existing = await prisma.providerTariffPlan.findFirst({
      where: { id: req.params.planId, organizationId: req.tenant.organizationId },
    });
    if (!existing) throw httpError(404, 'TARIFF_PLAN_NOT_FOUND', 'Tariff plan not found');
    await prisma.providerTariffPlan.delete({ where: { id: existing.id } });
    res.json({ success: true, data: { deletedId: existing.id } });
  })
);

// Provider issues a monthly check / invoice to an approved connected facility
providersRouter.post(
  '/invoices',
  requireCsrf,
  requireRole('OWNER', 'MANAGER'),
  asyncHandler(async (req, res) => {
    const org = await prisma.organization.findUnique({
      where: { id: req.tenant.organizationId },
      select: { id: true, name: true, kind: true },
    });
    if (!org || org.kind !== 'PROVIDER') {
      throw httpError(403, 'NOT_A_PROVIDER', 'Only Electricity Provider organizations can issue monthly checks');
    }

    const parsed = createInvoiceSchema.safeParse(req.body);
    if (!parsed.success) {
      throw httpError(400, 'INVALID_INVOICE', parsed.error.issues[0]?.message || 'Provide valid monthly check details');
    }

    const facility = await prisma.facility.findFirst({
      where: {
        id: parsed.data.facilityId,
        providerId: org.id,
        providerConnectionStatus: 'APPROVED',
      },
      include: { providerTariffPlan: true },
    });
    if (!facility) {
      throw httpError(404, 'CONNECTED_FACILITY_NOT_FOUND', 'Facility is not an approved customer of this provider');
    }

    const existingPaid = await prisma.providerInvoice.findFirst({
      where: {
        providerId: org.id,
        facilityId: facility.id,
        billingMonth: parsed.data.billingMonth,
        status: 'PAID',
      },
      select: { id: true },
    });
    if (existingPaid) {
      throw httpError(
        409,
        'INVOICE_ALREADY_PAID',
        `The monthly check for ${facility.name} (${parsed.data.billingMonth}) has already been paid`
      );
    }

    const kwhUsed = parsed.data.kwhUsed;
    const rate = facility.providerTariffPlan?.shoulderRate ?? 0.15;
    const amountUsd = parsed.data.amountUsd ?? Math.round(kwhUsed * rate * 100) / 100;

    const invoice = await prisma.providerInvoice.create({
      data: {
        providerId: org.id,
        consumerOrganizationId: facility.organizationId,
        facilityId: facility.id,
        billingMonth: parsed.data.billingMonth,
        kwhUsed,
        amountUsd,
        note: parsed.data.note || null,
        issuedById: req.auth.userId,
      },
      include: {
        consumerOrganization: { select: { id: true, name: true } },
        facility: { select: { id: true, name: true } },
      },
    });

    await createAlert({
      organizationId: facility.organizationId,
      facilityId: facility.id,
      category: 'HIGH_CONSUMPTION',
      severity: 'INFO',
      title: `Monthly electricity check (${parsed.data.billingMonth}) from ${org.name}`,
      message: `Amount due: $${amountUsd} for ${kwhUsed.toLocaleString()} kWh at ${facility.name}.`,
      createdById: req.auth.userId,
      app: req.app,
    });

    res.status(201).json({ success: true, data: { invoice } });
  })
);

// Consumer organization views its monthly checks from providers
providersRouter.get(
  '/my-invoices',
  requireRole('OWNER', 'MANAGER', 'ANALYST'),
  asyncHandler(async (req, res) => {
    const invoices = await prisma.providerInvoice.findMany({
      where: { consumerOrganizationId: req.tenant.organizationId },
      include: {
        provider: { select: { id: true, name: true } },
        facility: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 40,
    });
    res.json({ success: true, data: { invoices } });
  })
);

// Consumer organization pays a pending monthly check
providersRouter.patch(
  '/invoices/:invoiceId/pay',
  requireCsrf,
  requireRole('OWNER', 'MANAGER'),
  asyncHandler(async (req, res) => {
    const existing = await prisma.providerInvoice.findFirst({
      where: { id: req.params.invoiceId, consumerOrganizationId: req.tenant.organizationId },
      include: { facility: { select: { name: true } } },
    });
    if (!existing) throw httpError(404, 'INVOICE_NOT_FOUND', 'Monthly check not found');
    if (existing.status === 'PAID') throw httpError(409, 'ALREADY_PAID', 'This monthly check is already paid');

    const invoice = await prisma.providerInvoice.update({
      where: { id: existing.id },
      data: {
        status: 'PAID',
        paidById: req.auth.userId,
        paidAt: new Date(),
      },
      include: {
        provider: { select: { id: true, name: true } },
        facility: { select: { id: true, name: true } },
      },
    });

    await createAlert({
      organizationId: existing.providerId,
      category: 'OPTIMIZATION_RECOMMENDATION',
      severity: 'INFO',
      title: `Monthly check paid (${existing.billingMonth})`,
      message: `${existing.facility?.name ?? 'Customer'} paid $${existing.amountUsd} for ${existing.billingMonth}.`,
      createdById: req.auth.userId,
      app: req.app,
    });

    res.json({ success: true, data: { invoice } });
  })
);

// Provider sends an operational notification to connected consumer organization(s)
providersRouter.post(
  '/notifications',
  requireCsrf,
  requireRole('OWNER', 'MANAGER'),
  asyncHandler(async (req, res) => {
    const org = await prisma.organization.findUnique({
      where: { id: req.tenant.organizationId },
      select: { id: true, name: true, kind: true },
    });
    if (!org || org.kind !== 'PROVIDER') {
      throw httpError(403, 'NOT_A_PROVIDER', 'Only Electricity Provider organizations can send grid notifications');
    }

    const parsed = providerNotifySchema.safeParse(req.body);
    if (!parsed.success) {
      throw httpError(400, 'INVALID_NOTIFICATION', parsed.error.issues[0]?.message || 'Provide valid notification details');
    }

    const targets = await prisma.facility.findMany({
      where: {
        providerId: org.id,
        providerConnectionStatus: 'APPROVED',
        ...(parsed.data.facilityId !== 'all' ? { id: parsed.data.facilityId } : {}),
      },
      select: { id: true, name: true, organizationId: true },
    });
    if (!targets.length) {
      throw httpError(404, 'NO_CONNECTED_FACILITIES', 'No approved connected facilities found for this notification');
    }

    const alerts = await Promise.all(
      targets.map((fac) =>
        createAlert({
          organizationId: fac.organizationId,
          facilityId: fac.id,
          category: 'HIGH_CONSUMPTION',
          severity: parsed.data.severity,
          title: `[${org.name}] ${parsed.data.title}`,
          message: parsed.data.message,
          metadata: { fromProviderId: org.id, fromProviderName: org.name },
          createdById: req.auth.userId,
          app: req.app,
        })
      )
    );

    res.status(201).json({ success: true, data: { sentCount: alerts.length, alerts } });
  })
);
