import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, httpError } from '../lib/http.js';
import { prisma } from '../lib/prisma.js';
import { requireAuth, requireCsrf, requireOrganization, requireRole } from '../middleware/auth.js';
import { createAlert } from '../services/alertService.js';
import { recordAuditLog } from '../services/auditService.js';
import { billableUsage, closeInvoiceAlerts, invoiceInclude, issueInvoice, sendInvoiceAlert, usd } from '../services/billing.js';
import { energyBuckets, latestReadings } from '../services/energyRollup.js';
import { activeAssets, GENERATOR_TYPES, totalCapacityKw } from '../services/facilityEstimateService.js';
import { facilityReservationKw } from '../services/providerAllocation.js';

export const providersRouter = Router();

const reviewConnectionSchema = z.object({
  status: z.enum(['APPROVED', 'REJECTED']),
});

const createInvoiceSchema = z.object({
  facilityId: z.string().min(1),
  billingMonth: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use YYYY-MM billing month format'),
  kwhUsed: z.coerce.number().positive().max(100_000_000),
  amountUsd: z.coerce.number().positive().max(100_000_000).optional(),
  note: z.string().trim().max(300).optional().default(''),
});

const editInvoiceSchema = createInvoiceSchema.pick({ kwhUsed: true }).extend({
  amountUsd: z.coerce.number().positive().max(100_000_000),
  note: z.string().trim().max(300).optional(),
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
  maxGridCapacityKw: z.coerce.number().positive().max(1_000_000).optional(),
  maxGridCapacityAmps: z.coerce.number().positive().max(100_000).default(100),
  capacityPhase: z.enum(['SINGLE_PHASE', 'THREE_PHASE']).default('THREE_PHASE'),
  capacityVoltageV: z.coerce.number().positive().max(1000).default(400),
  isDefault: z.boolean().optional().default(false),
});

const serviceAreasSchema = z.object({
  cities: z.array(z.string().trim().min(2).max(100)).max(100),
});

const supplyAssetsSchema = z.object({
  assets: z.array(z.object({
    id: z.string().min(1).max(64).default(() => randomUUID()),
    name: z.string().trim().min(1).max(100),
    assetType: z.enum(['GRID_CONNECTION', 'SOLAR_PANELS', 'DIESEL_GENERATOR', 'NATURAL_GAS_GENERATOR', 'BATTERY_STORAGE']),
    status: z.enum(['ONLINE', 'OFFLINE', 'WARNING', 'FAULT', 'STANDBY']).default('ONLINE'),
    capacityAmps: z.coerce.number().positive().max(100_000).optional(),
    phase: z.enum(['SINGLE_PHASE', 'THREE_PHASE']).default('THREE_PHASE'),
    voltageV: z.coerce.number().positive().max(1000).default(400),
    panelCount: z.coerce.number().int().positive().max(100_000).optional(),
    panelRatingKw: z.coerce.number().refine((value) => [0.55, 0.61, 0.73].includes(value)).optional(),
    energyCapacityKwh: z.coerce.number().positive().max(10_000_000).optional(),
    batteryChargePct: z.coerce.number().min(0).max(100).optional(),
    commissionedOn: z.string().date().optional(),
    serviceLifeYears: z.coerce.number().positive().max(100).optional(),
    fuelCapacityLitres: z.coerce.number().positive().max(10_000_000).optional(),
    fuelLevelLitres: z.coerce.number().nonnegative().max(10_000_000).optional(),
    fuelRateLitresPerHour: z.coerce.number().positive().max(100_000).optional(),
  }).refine((asset) => asset.assetType !== 'BATTERY_STORAGE' || (asset.energyCapacityKwh != null && asset.batteryChargePct != null), {
    message: 'Battery assets need stored energy capacity and current charge level', path: ['energyCapacityKwh'],
  }).refine((asset) => asset.assetType !== 'SOLAR_PANELS' || (asset.panelCount != null && asset.panelRatingKw != null), {
    message: 'Solar panels need a panel count and module rating', path: ['panelCount'],
  }).refine((asset) => asset.assetType === 'SOLAR_PANELS' || asset.capacityAmps != null, {
    message: 'Enter a current capacity for this provider source', path: ['capacityAmps'],
  })).max(100),
});

function capacityKwFromAmps(amps, phase, voltage) {
  return Number(amps) * Number(voltage) * (phase === 'THREE_PHASE' ? Math.sqrt(3) : 1) * 0.9 / 1000;
}

function normalizeSupplyAssets(assets) {
  return assets.map((asset) => ({
    ...asset,
    status: asset.status || 'ONLINE',
    metadata: asset.assetType === 'BATTERY_STORAGE' ? { energyCapacityKwh: asset.energyCapacityKwh } : null,
    capacityKw: asset.assetType === 'SOLAR_PANELS'
      ? asset.panelCount * asset.panelRatingKw
      : capacityKwFromAmps(asset.capacityAmps, asset.phase, asset.voltageV),
  }));
}

// Provider connections have no daytime-only service window, so only
// dispatchable generators and explicit grid capacity are firm overnight.
// Solar and storage still contribute to estimates, but cannot guarantee
// a connection's full plan limit across the day and night.
function declaredFirmProviderCapacityKw(assets) {
  return totalCapacityKw(activeAssets(Array.isArray(assets) ? assets : [], 'GRID_CONNECTION', ...GENERATOR_TYPES));
}

const recordInvoice = (req, action, invoice) => recordAuditLog({
  organizationId: req.tenant.organizationId, userId: req.auth.userId, action, resourceType: 'ProviderInvoice', resourceId: invoice.id, req,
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
        serviceCities: true,
        supplyAssets: true,
        tariffPlans: {
          orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
        },
      },
      orderBy: { name: 'asc' },
    });
    res.json({ success: true, data: { providers } });
  })
);

providersRouter.patch(
  '/supply-assets',
  requireCsrf,
  requireRole('OWNER', 'MANAGER'),
  asyncHandler(async (req, res) => {
    const org = await prisma.organization.findUnique({ where: { id: req.tenant.organizationId }, select: { id: true, kind: true, supplyAssets: true } });
    if (!org || org.kind !== 'PROVIDER') throw httpError(403, 'NOT_A_PROVIDER', 'Only provider organizations can set supply assets');
    const previousAssets = Array.isArray(org.supplyAssets) ? org.supplyAssets : [];
    // The sampler moves charge and fuel every 10 minutes, so a level the form did not change keeps its stored value.
    const assets = !Array.isArray(req.body?.assets) ? undefined : req.body.assets.map((asset) => {
      const stored = previousAssets.find((previous) => previous.assetType === asset?.assetType &&
        (previous.id ? previous.id === asset.id : previous.name === asset.name));
      return stored ? { ...asset, batteryChargePct: asset.batteryChargePct ?? stored.batteryChargePct, fuelLevelLitres: asset.fuelLevelLitres ?? stored.fuelLevelLitres } : asset;
    });
    const parsed = supplyAssetsSchema.safeParse({ assets });
    if (!parsed.success) throw httpError(400, 'INVALID_SUPPLY_ASSETS', parsed.error.issues[0]?.message || 'Provide valid supply asset details');
    const supplyAssets = normalizeSupplyAssets(parsed.data.assets);
    const updated = await prisma.organization.update({ where: { id: org.id }, data: { supplyAssets }, select: { id: true, supplyAssets: true } });
    for (const asset of supplyAssets) {
      if (asset.status === 'FAULT' && !previousAssets.some((previous) => previous.name === asset.name && previous.status === 'FAULT')) {
        await createAlert({
          organizationId: org.id,
          category: 'EQUIPMENT_FAILURE',
          severity: 'CRITICAL',
          title: `${asset.name} marked as faulty`,
          message: 'A technician or manager marked this provider supply asset as faulty. Review connected sites and check the equipment.',
          createdById: req.auth.userId,
          app: req.app,
        });
      }
    }
    res.json({ success: true, data: { provider: updated } });
  })
);

providersRouter.patch(
  '/service-areas',
  requireCsrf,
  requireRole('OWNER', 'MANAGER'),
  asyncHandler(async (req, res) => {
    const org = await prisma.organization.findUnique({ where: { id: req.tenant.organizationId }, select: { id: true, kind: true } });
    if (!org || org.kind !== 'PROVIDER') throw httpError(403, 'NOT_A_PROVIDER', 'Only provider organizations can set service areas');
    const parsed = serviceAreasSchema.safeParse(req.body);
    if (!parsed.success) throw httpError(400, 'INVALID_SERVICE_AREAS', 'Provide a list of valid cities');
    const serviceCities = [...new Map(parsed.data.cities.map((city) => [city.toLocaleLowerCase(), city])).values()];
    const updated = await prisma.organization.update({ where: { id: org.id }, data: { serviceCities }, select: { id: true, serviceCities: true } });
    res.json({ success: true, data: { provider: updated } });
  })
);

// Provider company dashboard: connected consumer facilities, aggregated demand, and tariff plans
providersRouter.get(
  '/dashboard',
  requireRole('OWNER', 'MANAGER', 'ANALYST', 'TECHNICIAN'),
  asyncHandler(async (req, res) => {
    const org = await prisma.organization.findUnique({
      where: { id: req.tenant.organizationId },
      select: { id: true, name: true, kind: true, category: true, serviceCities: true, supplyAssets: true },
    });
    if (!org || org.kind !== 'PROVIDER') {
      throw httpError(403, 'NOT_A_PROVIDER', 'Switch to an Electricity Provider organization to view this dashboard');
    }

    const thirtyDaysAgo = new Date(Date.now() - 30 * 86400000);
    const [tariffPlans, connectedFacilities, invoices, invoiceTotals] = await Promise.all([
      prisma.providerTariffPlan.findMany({
        where: { organizationId: org.id },
        include: { _count: { select: { facilities: true } } },
        orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
      }),
      prisma.facility.findMany({
        where: { providerId: org.id },
        include: {
          organization: { select: { id: true, name: true, category: true } },
          providerTariffPlan: true,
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
      prisma.providerInvoice.groupBy({ by: ['status'], where: { providerId: org.id }, _sum: { amountUsd: true } }),
    ]);
    // A facility that is not approved is not a customer yet, so its readings stay private.
    const approvedIds = connectedFacilities.filter((f) => f.providerConnectionStatus === 'APPROVED').map((f) => f.id);
    const [hours, readings] = await Promise.all([
      energyBuckets({ facilityIds: approvedIds, since: thirtyDaysAgo }),
      latestReadings(approvedIds, { since: thirtyDaysAgo }),
    ]);
    const latestByFacility = new Map(readings.map((reading) => [reading.facilityId, reading]));

    const mapFacilityRow = (f) => {
      const latest = latestByFacility.get(f.id);
      const currentLoadKw = latest ? Number(latest.powerDemandKw ?? 0) : null;
      const supplied = hours.filter((row) => row.facilityId === f.id);
      const usage = supplied.length ? billableUsage(f, supplied) : null;
      const estimatedMonthlyKwh = usage?.kwhUsed ?? null;
      const estimatedMonthlyBillUsd = usage?.amountUsd ?? null;
      return {
        id: f.id,
        name: f.name,
        address: f.address,
        cityName: f.cityName,
        estimatedDemandAmps: Number(String(f.gridConnection || '').match(/Estimated building demand\s+([\d.]+)\s*A/i)?.[1] ?? 0) || null,
        latitude: f.latitude,
        longitude: f.longitude,
        buildingAreaSqm: f.buildingAreaSqm,
        facilityType: f.facilityType,
        organizationName: f.organization.name,
        organizationCategory: f.organization.category,
        tariffPlanName: f.providerTariffPlan?.name ?? f.energyTariff,
        providerConnectionStatus: f.providerConnectionStatus,
        estimatedBaseLoadKw: f.estimatedBaseLoadKw,
        estimatedRequestKw: Number(f.estimatedBaseLoadKw || f.providerTariffPlan?.maxGridCapacityKw || 0),
        planCapacityKw: Number(f.providerTariffPlan?.maxGridCapacityKw || 0),
        currentLoadKw: currentLoadKw == null ? null : Math.round(currentLoadKw * 100) / 100,
        currentLoadSource: latest?.dataSource ?? null,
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
    const firmProviderCapacityKw = declaredFirmProviderCapacityKw(org.supplyAssets);
    const committedCapacityKw = customers.reduce((sum, facility) => sum + facilityReservationKw({
      estimatedBaseLoadKw: facility.estimatedBaseLoadKw,
      providerTariffPlan: { maxGridCapacityKw: facility.planCapacityKw },
    }), 0);
    const availableCapacityKw = Math.max(0, firmProviderCapacityKw - committedCapacityKw);
    const totalContractedCapacityKw = committedCapacityKw;
    const invoiced = (status) => Number(invoiceTotals.find((item) => item.status === status)?._sum.amountUsd ?? 0);
    const totalPaidUsd = Math.round(invoiced('PAID') * 100) / 100;
    const totalBilledUsd = Math.round((invoiced('PAID') + invoiced('PENDING')) * 100) / 100;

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
          totalConnectedLoadKw: totalGridLoadKw,
          totalContractedCapacityKw,
          firmProviderCapacityKw,
          committedCapacityKw,
          availableCapacityKw,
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
      select: { id: true, name: true, kind: true, serviceCities: true, supplyAssets: true },
    });
    if (!org || org.kind !== 'PROVIDER') {
      throw httpError(403, 'NOT_A_PROVIDER', 'Only Electricity Provider organizations can review connection requests');
    }

    let updated;
    try {
      updated = await prisma.$transaction(async (tx) => {
      const currentProvider = await tx.organization.findUnique({
        where: { id: org.id },
        select: { serviceCities: true, supplyAssets: true },
      });
      const sourceCapacityKw = declaredFirmProviderCapacityKw(currentProvider?.supplyAssets);
      const facility = await tx.facility.findFirst({
        where: { id: req.params.facilityId, providerId: org.id },
        include: { providerTariffPlan: true },
      });
      if (!facility) throw httpError(404, 'CONNECTION_REQUEST_NOT_FOUND', 'Connection request not found for this provider');

      if (parsed.data.status === 'APPROVED') {
        const servedCityNames = (currentProvider?.serviceCities ?? []).map((city) => city.trim().toLocaleLowerCase());
        const facilityCity = String(facility.cityName || '').split(',')[0].trim().toLocaleLowerCase();
        if (servedCityNames.length && !servedCityNames.includes(facilityCity)) {
          throw httpError(409, 'PROVIDER_DOES_NOT_SERVE_CITY', `This provider has not listed service in ${facility.cityName || 'the facility city'}. Add the city to provider coverage first.`);
        }
        if (!facility.providerTariffPlan) {
          throw httpError(409, 'PROVIDER_PLAN_REQUIRED', 'Choose a provider tariff plan before accepting this facility.');
        }

        const requestKw = Number(facility.estimatedBaseLoadKw || facility.providerTariffPlan.maxGridCapacityKw);
        if (requestKw > Number(facility.providerTariffPlan.maxGridCapacityKw) + 0.01) {
          throw httpError(409, 'PROVIDER_PLAN_CAPACITY_TOO_LOW', `The facility's estimated demand is ${requestKw.toFixed(1)} kW, above the selected plan limit of ${Number(facility.providerTariffPlan.maxGridCapacityKw).toFixed(1)} kW. Select a larger plan.`);
        }

        const approvedFacilities = await tx.facility.findMany({
          where: { providerId: org.id, providerConnectionStatus: 'APPROVED', id: { not: facility.id } },
          include: { providerTariffPlan: true },
        });
        const committedKw = approvedFacilities.reduce((sum, connected) => sum + facilityReservationKw(connected), 0);
        const availableKw = Math.max(0, sourceCapacityKw - committedKw);
        const reservationKw = facilityReservationKw(facility);
        if (reservationKw > availableKw + 0.01) {
          throw httpError(409, 'PROVIDER_CAPACITY_EXCEEDED', `Cannot accept this facility yet: its plan would reserve ${reservationKw.toFixed(1)} kW, but only ${availableKw.toFixed(1)} kW of firm 24/7 provider capacity remains. Add or upgrade generators or grid capacity, or free capacity from existing contracts.`);
        }
      }

      const updateData = {
        providerConnectionStatus: parsed.data.status,
        providerReviewedAt: new Date(),
      };
      if (parsed.data.status === 'APPROVED' && facility.providerTariffPlan) {
        updateData.energyTariff = `${facility.providerTariffPlan.name} ($${facility.providerTariffPlan.shoulderRate}/kWh)`;
      }
      return tx.facility.update({
        where: { id: facility.id },
        data: updateData,
        include: { organization: { select: { id: true, name: true } }, providerTariffPlan: true },
      });
      }, { isolationLevel: 'Serializable' });
    } catch (cause) {
      if (cause?.code === 'P2034') {
        throw httpError(409, 'PROVIDER_CAPACITY_CHANGED', 'Provider capacity changed while this request was being reviewed. Refresh the page and try again.');
      }
      throw cause;
    }

    const facility = updated;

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
        maxGridCapacityKw: req.body.maxGridCapacityKw != null
          ? parsed.data.maxGridCapacityKw
          : capacityKwFromAmps(parsed.data.maxGridCapacityAmps, parsed.data.capacityPhase, parsed.data.capacityVoltageV),
        maxGridCapacityAmps: req.body.maxGridCapacityKw != null ? null : parsed.data.maxGridCapacityAmps,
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
      include: { _count: { select: { facilities: true } } },
    });
    if (!existing) throw httpError(404, 'TARIFF_PLAN_NOT_FOUND', 'Tariff plan not found');
    if (existing._count.facilities) {
      throw httpError(409, 'TARIFF_PLAN_IN_USE', `Facilities using this plan: ${existing._count.facilities}. Move them to another plan first; deleting it would remove their capacity limit.`);
    }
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

    const existing = await prisma.providerInvoice.findFirst({
      where: { providerId: org.id, facilityId: facility.id, billingMonth: parsed.data.billingMonth, status: { not: 'VOID' } },
      select: { status: true },
    });
    if (existing) {
      throw httpError(
        409,
        existing.status === 'PAID' ? 'INVOICE_ALREADY_PAID' : 'INVOICE_ALREADY_ISSUED',
        `The monthly check for ${facility.name} (${parsed.data.billingMonth}) has already been ${existing.status === 'PAID' ? 'paid' : 'issued'}`
      );
    }

    const kwhUsed = parsed.data.kwhUsed;
    const rate = facility.providerTariffPlan?.shoulderRate ?? 0.15;
    const amountUsd = parsed.data.amountUsd ?? Math.round(kwhUsed * rate * 100) / 100;

    const invoice = await issueInvoice({
      providerId: org.id,
      consumerOrganizationId: facility.organizationId,
      facilityId: facility.id,
      billingMonth: parsed.data.billingMonth,
      kwhUsed,
      amountUsd,
      note: parsed.data.note || null,
      issuedById: req.auth.userId,
    }, { app: req.app });
    await recordInvoice(req, 'INVOICE_ISSUED', invoice);

    res.status(201).json({ success: true, data: { invoice } });
  })
);

// Only the provider that issued a check can change it.
async function findIssuedInvoice(req) {
  const invoice = await prisma.providerInvoice.findFirst({ where: { id: req.params.invoiceId, providerId: req.tenant.organizationId } });
  if (!invoice) throw httpError(404, 'INVOICE_NOT_FOUND', 'Monthly check not found');
  return invoice;
}

const notPending = () => httpError(409, 'INVOICE_NOT_PENDING', 'Only an unpaid monthly check can be edited or sent again');

providersRouter.patch(
  '/invoices/:invoiceId',
  requireCsrf,
  requireRole('OWNER', 'MANAGER'),
  asyncHandler(async (req, res) => {
    const parsed = editInvoiceSchema.safeParse(req.body);
    if (!parsed.success) throw httpError(400, 'INVALID_INVOICE', parsed.error.issues[0]?.message || 'Provide valid monthly check details');
    const { id } = await findIssuedInvoice(req);
    // The PENDING condition keeps the amount of a check that is being paid at the same moment.
    const { count } = await prisma.providerInvoice.updateMany({ where: { id, status: 'PENDING' }, data: parsed.data });
    if (!count) throw notPending();
    const invoice = await prisma.providerInvoice.findUnique({ where: { id }, include: invoiceInclude });
    await sendInvoiceAlert(invoice, 'UPDATED', { userId: req.auth.userId, app: req.app });
    await recordInvoice(req, 'INVOICE_UPDATED', invoice);
    res.json({ success: true, data: { invoice } });
  })
);

providersRouter.post(
  '/invoices/:invoiceId/resend',
  requireCsrf,
  requireRole('OWNER', 'MANAGER'),
  asyncHandler(async (req, res) => {
    const { id } = await findIssuedInvoice(req);
    const invoice = await prisma.providerInvoice.findUnique({ where: { id }, include: invoiceInclude });
    if (invoice.status !== 'PENDING') throw notPending();
    await sendInvoiceAlert(invoice, 'REMINDER', { userId: req.auth.userId, app: req.app });
    await recordInvoice(req, 'INVOICE_RESENT', invoice);
    res.json({ success: true, data: { invoice } });
  })
);

providersRouter.post(
  '/invoices/:invoiceId/void',
  requireCsrf,
  requireRole('OWNER', 'MANAGER'),
  asyncHandler(async (req, res) => {
    const { id } = await findIssuedInvoice(req);
    const { count } = await prisma.providerInvoice.updateMany({ where: { id, status: { not: 'VOID' } }, data: { status: 'VOID', voidedAt: new Date() } });
    if (!count) throw httpError(409, 'INVOICE_VOID', 'This monthly check was cancelled');
    const invoice = await prisma.providerInvoice.findUnique({ where: { id }, include: invoiceInclude });
    await closeInvoiceAlerts(invoice, { userId: req.auth.userId, app: req.app });
    await createAlert({
      organizationId: invoice.consumerOrganizationId,
      facilityId: invoice.facilityId,
      category: 'BILLING',
      severity: 'INFO',
      title: `Electricity check cancelled (${invoice.billingMonth})`,
      message: `${invoice.provider.name} cancelled the check of ${usd(invoice.amountUsd)} for ${invoice.facility.name}. There is nothing to pay for it.`,
      createdById: req.auth.userId,
      app: req.app,
    });
    await recordInvoice(req, 'INVOICE_VOIDED', invoice);
    res.json({ success: true, data: { invoice } });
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
    if (existing.status === 'VOID') throw httpError(409, 'INVOICE_VOID', 'This monthly check was cancelled');

    // The PENDING condition lets only one of two simultaneous payments through.
    const paid = await prisma.providerInvoice.updateMany({
      where: { id: existing.id, status: 'PENDING', amountUsd: existing.amountUsd },
      data: { status: 'PAID', paidById: req.auth.userId, paidAt: new Date() },
    });
    if (!paid.count) throw httpError(409, 'INVOICE_CHANGED', 'This monthly check was just paid or changed. Check it and try again.');
    await closeInvoiceAlerts(existing, { userId: req.auth.userId, app: req.app });
    const invoice = await prisma.providerInvoice.findUnique({
      where: { id: existing.id },
      include: {
        provider: { select: { id: true, name: true } },
        facility: { select: { id: true, name: true } },
      },
    });

    await createAlert({
      organizationId: existing.providerId,
      category: 'BILLING',
      severity: 'INFO',
      title: `Monthly check paid (${existing.billingMonth})`,
      message: `${existing.facility?.name ?? 'Customer'} paid ${usd(existing.amountUsd)} for ${existing.billingMonth}.`,
      createdById: req.auth.userId,
      app: req.app,
    });
    await recordInvoice(req, 'INVOICE_PAID', invoice);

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
