import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, httpError } from '../lib/http.js';
import { prisma } from '../lib/prisma.js';
import { requireAuth, requireCsrf, requireOrganization } from '../middleware/auth.js';

export const dashboardRouter = Router();

const DEFAULT_WIDGETS = [
  { id: 'kpi-total-consumption', type: 'kpi-total-consumption', size: 'sm', visible: true },
  { id: 'kpi-current-demand', type: 'kpi-current-demand', size: 'sm', visible: true },
  { id: 'kpi-energy-cost', type: 'kpi-energy-cost', size: 'sm', visible: true },
  { id: 'kpi-renewable-share', type: 'kpi-renewable-share', size: 'sm', visible: true },
  { id: 'kpi-grid-dependency', type: 'kpi-grid-dependency', size: 'sm', visible: true },
  { id: 'kpi-battery-charge', type: 'kpi-battery-charge', size: 'sm', visible: true },
  { id: 'kpi-carbon-emissions', type: 'kpi-carbon-emissions', size: 'sm', visible: true },
  { id: 'kpi-active-alerts', type: 'kpi-active-alerts', size: 'sm', visible: true },
  { id: 'kpi-efficiency-score', type: 'kpi-efficiency-score', size: 'sm', visible: true },
  { id: 'kpi-predicted-consumption', type: 'kpi-predicted-consumption', size: 'sm', visible: true },
  { id: 'chart-consumption-trend', type: 'chart-consumption-trend', size: 'lg', visible: true },
  { id: 'chart-renewable-vs-grid', type: 'chart-renewable-vs-grid', size: 'md', visible: true },
  { id: 'chart-forecast-comparison', type: 'chart-forecast-comparison', size: 'md', visible: true },
  { id: 'chart-cost-trend', type: 'chart-cost-trend', size: 'md', visible: true },
  { id: 'chart-facility-comparison', type: 'chart-facility-comparison', size: 'md', visible: true },
];

const widgetSchema = z.object({
  id: z.string().min(1).max(64),
  type: z.string().min(1).max(64),
  size: z.enum(['sm', 'md', 'lg']),
  visible: z.boolean(),
});

const layoutPayloadSchema = z.object({
  widgets: z.array(widgetSchema).min(1).max(30),
});

const overviewQuerySchema = z.object({
  facilityId: z.string().optional().default('all'),
  dateRange: z.enum(['24h', '7d', '30d', '90d']).optional().default('7d'),
  period: z.enum(['hourly', 'daily', 'weekly', 'monthly']).optional().default('daily'),
  source: z.enum(['all', 'grid', 'solar', 'battery', 'generator']).optional().default('all'),
});

function hashSeed(input) {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function buildLabels(period, dateRange) {
  if (period === 'hourly') {
    const count = dateRange === '24h' ? 24 : 12;
    return Array.from({ length: count }, (_, i) => `${String(i).padStart(2, '0')}:00`);
  }
  if (period === 'weekly') {
    const count = dateRange === '90d' ? 12 : 8;
    return Array.from({ length: count }, (_, i) => `Wk ${i + 1}`);
  }
  if (period === 'monthly') {
    return ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  }
  const count = dateRange === '24h' ? 1 : dateRange === '7d' ? 7 : dateRange === '30d' ? 14 : 30;
  return Array.from({ length: count }, (_, i) => `Day ${i + 1}`);
}

function generateSeries({ seed, period, dateRange, source, facilityCount }) {
  const labels = buildLabels(period, dateRange);
  const periodMultiplier = period === 'hourly' ? 1 : period === 'daily' ? 22 : period === 'weekly' ? 150 : 640;
  const scale = Math.max(1, facilityCount) * periodMultiplier;

  return labels.map((label, idx) => {
    const wave = 0.85 + 0.3 * Math.sin((idx + (seed % 7)) * 0.65);
    const solarWave = Math.max(0.15, 0.55 + 0.45 * Math.cos((idx - 2) * 0.5));
    const gridKwh = Math.round(scale * 0.54 * wave);
    const solarKwh = Math.round(scale * 0.28 * solarWave);
    const batteryKwh = Math.round(scale * 0.11 * (0.9 + (idx % 3) * 0.08));
    const generatorKwh = Math.round(scale * 0.07 * (idx % 4 === 0 ? 1.2 : 0.7));

    const filteredTotal =
      source === 'grid'
        ? gridKwh
        : source === 'solar'
          ? solarKwh
          : source === 'battery'
            ? batteryKwh
            : source === 'generator'
              ? generatorKwh
              : gridKwh + solarKwh + batteryKwh + generatorKwh;

    const predictedKwh = Math.round(filteredTotal * (0.96 + ((idx + seed) % 5) * 0.02));
    const costUsd = Math.round(
      (source === 'solar' || source === 'battery' ? filteredTotal * 0.03 : filteredTotal * 0.14) * 100
    ) / 100;

    return {
      label,
      totalKwh: filteredTotal,
      gridKwh: source === 'all' || source === 'grid' ? gridKwh : 0,
      solarKwh: source === 'all' || source === 'solar' ? solarKwh : 0,
      batteryKwh: source === 'all' || source === 'battery' ? batteryKwh : 0,
      generatorKwh: source === 'all' || source === 'generator' ? generatorKwh : 0,
      predictedKwh,
      costUsd,
    };
  });
}

dashboardRouter.get(
  '/overview',
  requireAuth,
  requireOrganization,
  asyncHandler(async (req, res) => {
    const parsed = overviewQuerySchema.safeParse(req.query);
    if (!parsed.success) throw httpError(400, 'INVALID_FILTERS', 'Invalid dashboard filter parameters');
    const { facilityId, dateRange, period, source } = parsed.data;

    const facilities = await prisma.facility.findMany({
      where: { organizationId: req.tenant.organizationId },
      select: { id: true, name: true },
      orderBy: { createdAt: 'asc' },
    });

    if (facilityId !== 'all' && !facilities.some((f) => f.id === facilityId)) {
      throw httpError(404, 'FACILITY_NOT_FOUND', 'Facility not found in this organization');
    }

    const activeFacilities = facilityId === 'all' ? facilities : facilities.filter((f) => f.id === facilityId);
    const seed = hashSeed(`${req.tenant.organizationId}:${facilityId}:${dateRange}:${period}:${source}`);
    const series = generateSeries({
      seed,
      period,
      dateRange,
      source,
      facilityCount: activeFacilities.length || 1,
    });

    const totalConsumptionKwh = series.reduce((sum, pt) => sum + pt.totalKwh, 0);
    const totalGridKwh = series.reduce((sum, pt) => sum + pt.gridKwh, 0);
    const totalSolarKwh = series.reduce((sum, pt) => sum + pt.solarKwh, 0);
    const totalBatteryKwh = series.reduce((sum, pt) => sum + pt.batteryKwh, 0);
    const energyCostUsd = Math.round(series.reduce((sum, pt) => sum + pt.costUsd, 0) * 100) / 100;
    const predictedConsumptionKwh = series.reduce((sum, pt) => sum + pt.predictedKwh, 0);

    const renewableKwh = totalSolarKwh + totalBatteryKwh;
    const renewableSharePct = totalConsumptionKwh > 0 ? Math.round((renewableKwh / totalConsumptionKwh) * 1000) / 10 : 0;
    const gridDependencyPct = totalConsumptionKwh > 0 ? Math.round((totalGridKwh / totalConsumptionKwh) * 1000) / 10 : 0;
    const currentDemandKw = Math.round((series[series.length - 1]?.totalKwh ?? 120) / (period === 'hourly' ? 1 : 18));
    const batteryChargePct = 62 + (seed % 31);
    const carbonEmissionsKg = Math.round(totalGridKwh * 0.41);
    const efficiencyScore = Math.min(96, 74 + Math.round(renewableSharePct * 0.35));
    const criticalCount = seed % 2;
    const warningCount = 1 + (seed % 3);

    const facilityComparison = facilities.map((facility, idx) => {
      const fSeed = hashSeed(facility.id);
      const base = 1800 + (fSeed % 2400) + idx * 320;
      const renPct = 24 + (fSeed % 38);
      return {
        facilityId: facility.id,
        facilityName: facility.name,
        consumptionKwh: base,
        costUsd: Math.round(base * 0.13 * 100) / 100,
        renewablePct: renPct,
        efficiencyScore: Math.min(95, 70 + Math.round(renPct * 0.4)),
      };
    });

    const primaryFacilityName = activeFacilities[0]?.name ?? 'Main Facility';
    const alerts = [
      ...(criticalCount > 0
        ? [
            {
              id: 'alt-peak-demand',
              severity: 'critical',
              title: 'Peak demand threshold exceeded (92% of contracted capacity)',
              facilityName: primaryFacilityName,
              timestamp: '12m ago',
            },
          ]
        : []),
      {
        id: 'alt-battery-reserve',
        severity: 'warning',
        title: 'Battery storage reserve scheduled for peak-shaving dispatch',
        facilityName: primaryFacilityName,
        timestamp: '48m ago',
      },
      {
        id: 'alt-solar-yield',
        severity: 'info',
        title: 'Solar array output tracking 6.4% above 7-day baseline',
        facilityName: primaryFacilityName,
        timestamp: '2h ago',
      },
    ];

    res.json({
      success: true,
      data: {
        filters: { facilityId, dateRange, period, source },
        facilities,
        kpis: {
          totalConsumptionKwh,
          consumptionDeltaPct: -4.2,
          currentDemandKw,
          peakDemandKw: Math.round(currentDemandKw * 1.24),
          energyCostUsd,
          costDeltaPct: -3.1,
          renewableSharePct,
          solarKwh: totalSolarKwh,
          gridDependencyPct,
          gridKwh: totalGridKwh,
          batteryChargePct,
          batteryStatus: batteryChargePct > 75 ? 'Charging' : 'Discharging',
          carbonEmissionsKg,
          carbonDeltaPct: -5.8,
          activeAlerts: criticalCount + warningCount,
          criticalAlerts: criticalCount,
          warningAlerts: warningCount,
          efficiencyScore,
          efficiencyGrade: efficiencyScore >= 85 ? 'A' : efficiencyScore >= 75 ? 'B' : 'C',
          predictedConsumptionKwh,
          forecastConfidencePct: 92,
        },
        series: {
          consumption: series,
          facilityComparison,
        },
        alerts,
      },
    });
  })
);

dashboardRouter.get(
  '/layout',
  requireAuth,
  requireOrganization,
  asyncHandler(async (req, res) => {
    const existing = await prisma.dashboardLayout.findUnique({
      where: {
        userId_organizationId: {
          userId: req.auth.userId,
          organizationId: req.tenant.organizationId,
        },
      },
    });

    res.json({
      success: true,
      data: {
        widgets: existing ? existing.widgets : DEFAULT_WIDGETS,
        isDefault: !existing,
      },
    });
  })
);

dashboardRouter.put(
  '/layout',
  requireAuth,
  requireCsrf,
  requireOrganization,
  asyncHandler(async (req, res) => {
    const parsed = layoutPayloadSchema.safeParse(req.body);
    if (!parsed.success) throw httpError(400, 'INVALID_LAYOUT', 'Invalid dashboard layout payload');

    const saved = await prisma.dashboardLayout.upsert({
      where: {
        userId_organizationId: {
          userId: req.auth.userId,
          organizationId: req.tenant.organizationId,
        },
      },
      update: { widgets: parsed.data.widgets },
      create: {
        userId: req.auth.userId,
        organizationId: req.tenant.organizationId,
        widgets: parsed.data.widgets,
      },
    });

    res.json({
      success: true,
      data: {
        widgets: saved.widgets,
        isDefault: false,
      },
    });
  })
);

dashboardRouter.delete(
  '/layout',
  requireAuth,
  requireCsrf,
  requireOrganization,
  asyncHandler(async (req, res) => {
    await prisma.dashboardLayout.deleteMany({
      where: {
        userId: req.auth.userId,
        organizationId: req.tenant.organizationId,
      },
    });

    res.json({
      success: true,
      data: {
        widgets: DEFAULT_WIDGETS,
        isDefault: true,
      },
    });
  })
);
