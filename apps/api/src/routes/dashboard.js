import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, httpError } from '../lib/http.js';
import { prisma } from '../lib/prisma.js';
import { requireAuth, requireCsrf, requireOrganization } from '../middleware/auth.js';
import { measurementSourceKwh } from '../services/sourceAttribution.js';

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

function bucketStart(date, period) {
  const d = new Date(date);
  if (period === 'hourly') d.setUTCMinutes(0, 0, 0);
  else if (period === 'weekly') { d.setUTCHours(0, 0, 0, 0); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); }
  else if (period === 'monthly') { d.setUTCHours(0, 0, 0, 0); d.setUTCDate(1); }
  else d.setUTCHours(0, 0, 0, 0);
  return d;
}

function formatBucket(date, period) {
  if (period === 'hourly') return date.toISOString().slice(11, 16);
  if (period === 'monthly') return date.toLocaleDateString('en', { month: 'short', year: '2-digit', timeZone: 'UTC' });
  if (period === 'weekly') return `Week of ${date.toISOString().slice(5, 10)}`;
  return date.toISOString().slice(5, 10);
}

function tariffRate(tariff) {
  const match = String(tariff ?? '').match(/\$?\s*(\d+(?:\.\d+)?)/);
  return match ? Number(match[1]) : null;
}

function facilityTariffRate(facility, date) {
  const plan = facility?.providerTariffPlan;
  if (plan && [plan.offPeakRate, plan.shoulderRate, plan.peakRate].every((rate) => Number(rate) > 0)) {
    let hour = date.getUTCHours();
    try {
      hour = Number(new Intl.DateTimeFormat('en', { timeZone: facility.timeZone || 'UTC', hour: '2-digit', hourCycle: 'h23' }).format(date));
    } catch { /* use UTC if facility timezone is invalid */ }
    const peak = Number(plan.peakStartHour) <= Number(plan.peakEndHour)
      ? hour >= Number(plan.peakStartHour) && hour <= Number(plan.peakEndHour)
      : hour >= Number(plan.peakStartHour) || hour <= Number(plan.peakEndHour);
    if (peak) return Number(plan.peakRate);
    return hour >= 7 && hour <= 22 ? Number(plan.shoulderRate) : Number(plan.offPeakRate);
  }
  return tariffRate(facility?.energyTariff);
}

dashboardRouter.get(
  '/overview',
  requireAuth,
  requireOrganization,
  asyncHandler(async (req, res) => {
    const parsed = overviewQuerySchema.safeParse(req.query);
    if (!parsed.success) throw httpError(400, 'INVALID_FILTERS', 'Invalid dashboard filter parameters');
    const { facilityId, dateRange, period, source } = parsed.data;
    const org = await prisma.organization.findUnique({ where: { id: req.tenant.organizationId }, select: { kind: true } });
    const facilities = await prisma.facility.findMany({
      where: org?.kind === 'PROVIDER'
        ? { providerId: req.tenant.organizationId, providerConnectionStatus: 'APPROVED' }
        : { organizationId: req.tenant.organizationId },
      select: { id: true, name: true },
      orderBy: { createdAt: 'asc' },
    });
    const facilityIds = facilities.map((facility) => facility.id);

    if (facilityId !== 'all' && !facilities.some((f) => f.id === facilityId)) {
      throw httpError(404, 'FACILITY_NOT_FOUND', 'Facility not found in this organization');
    }

    const now = new Date();
    const rangeMs = { '24h': 86400000, '7d': 7 * 86400000, '30d': 30 * 86400000, '90d': 90 * 86400000 }[dateRange];
    const since = new Date(now.getTime() - rangeMs);
    const measurements = await prisma.energyMeasurement.findMany({
      where: { facilityId: facilityId !== 'all' ? facilityId : { in: facilityIds }, dataSource: { not: 'SIMULATED' }, recordedAt: { gte: since, lte: now } },
      include: { facility: { select: {
        id: true, name: true, energyTariff: true, timeZone: true,
        providerTariffPlan: { select: { offPeakRate: true, shoulderRate: true, peakRate: true, peakStartHour: true, peakEndHour: true } },
      } } },
      orderBy: { recordedAt: 'asc' },
      take: 10000,
    });
    const simulatedExcludedCount = await prisma.energyMeasurement.count({
      where: { facilityId: facilityId !== 'all' ? facilityId : { in: facilityIds }, dataSource: 'SIMULATED', recordedAt: { gte: since, lte: now } },
    });
    const buckets = new Map();
    let pricedMeasurementCount = 0;
    let unpricedMeasurementCount = 0;
    for (const m of measurements) {
      const start = bucketStart(m.recordedAt, period);
      const key = start.toISOString();
      const row = buckets.get(key) ?? { start, totalKwh: 0, gridKwh: 0, solarKwh: 0, batteryKwh: 0, generatorKwh: 0, unattributedKwh: 0, costUsd: 0, demandKw: 0, count: 0 };
      const kwh = Number(m.consumptionKwh || 0);
      const sourceEnergy = measurementSourceKwh(m);
      const renewableKwh = sourceEnergy.solarKwh;
      const gridKwh = sourceEnergy.gridKwh;
      const batteryKwh = sourceEnergy.batteryKwh;
      const generatorKwh = sourceEnergy.generatorKwh;
      const measuredSourceKwh = source === 'grid' ? gridKwh : source === 'solar' ? renewableKwh : source === 'generator' ? generatorKwh : source === 'battery' ? batteryKwh : kwh;
      row.totalKwh += measuredSourceKwh;
      row.gridKwh += source === 'all' || source === 'grid' ? gridKwh : 0;
      row.solarKwh += source === 'all' || source === 'solar' ? renewableKwh : 0;
      row.batteryKwh += source === 'all' || source === 'battery' ? batteryKwh : 0;
      row.generatorKwh += source === 'all' || source === 'generator' ? generatorKwh : 0;
      row.unattributedKwh += source === 'all' ? sourceEnergy.unattributedKwh : 0;
      const rate = facilityTariffRate(m.facility, m.recordedAt);
      if (rate != null && m.sourceBreakdownComplete) { row.costUsd += gridKwh * rate; pricedMeasurementCount += 1; }
      else unpricedMeasurementCount += 1;
      row.demandKw = Math.max(row.demandKw, Number(m.powerDemandKw || 0) + Number(m.unservedKw || 0));
      row.count += 1;
      buckets.set(key, row);
    }
    const series = [...buckets.values()].sort((a, b) => a.start - b.start).map((r) => ({
      label: formatBucket(r.start, period), totalKwh: Math.round(r.totalKwh * 100) / 100,
      gridKwh: Math.round(r.gridKwh * 100) / 100, solarKwh: Math.round(r.solarKwh * 100) / 100,
      batteryKwh: Math.round(r.batteryKwh * 100) / 100, generatorKwh: Math.round(r.generatorKwh * 100) / 100,
      unattributedKwh: Math.round(r.unattributedKwh * 100) / 100, predictedKwh: null, costUsd: unpricedMeasurementCount ? null : Math.round(r.costUsd * 100) / 100,
    }));
    const totalConsumptionKwh = series.reduce((sum, p) => sum + p.totalKwh, 0);
    const totalGridKwh = series.reduce((sum, p) => sum + p.gridKwh, 0);
    const totalSolarKwh = series.reduce((sum, p) => sum + p.solarKwh, 0);
    const totalGeneratorKwh = series.reduce((sum, p) => sum + p.generatorKwh, 0);
    const totalBatteryKwh = series.reduce((sum, p) => sum + p.batteryKwh, 0);
    const totalUnattributedKwh = series.reduce((sum, p) => sum + p.unattributedKwh, 0);
    const sourceBreakdownAvailable = measurements.some((measurement) => measurement.sourceBreakdownComplete);
    const completeSourceHistory = measurements.length > 0 && measurements.every((measurement) => measurement.sourceBreakdownComplete);
    const energyCostUsd = pricedMeasurementCount && !unpricedMeasurementCount
      ? Math.round(series.reduce((sum, p) => sum + p.costUsd, 0) * 100) / 100
      : null;
    const renewableSharePct = completeSourceHistory && totalConsumptionKwh ? Math.round(totalSolarKwh / totalConsumptionKwh * 1000) / 10 : null;
    const gridDependencyPct = completeSourceHistory && totalConsumptionKwh ? Math.round(totalGridKwh / totalConsumptionKwh * 1000) / 10 : null;
    const currentDemandKw = measurements.length
      ? Number(measurements.at(-1).powerDemandKw) + Number(measurements.at(-1).unservedKw || 0)
      : null;
    const peakDemandKw = measurements.length
      ? Math.max(...measurements.map((m) => Number(m.powerDemandKw || 0) + Number(m.unservedKw || 0)))
      : null;
    const latestBatteryMeasurement = [...measurements].reverse().find((measurement) => measurement.batterySocPct != null);
    const carbonEmissionsKg = Math.round(totalGridKwh * 0.41);
    const alertWhere = org?.kind === 'PROVIDER'
      ? { organizationId: req.tenant.organizationId, status: { not: 'RESOLVED' } }
      : { organizationId: req.tenant.organizationId, facilityId: facilityId !== 'all' ? facilityId : { in: facilityIds }, status: { not: 'RESOLVED' } };
    const [alerts, totalActiveAlerts, criticalAlertsCount, warningAlertsCount] = await Promise.all([
      prisma.alert.findMany({
        where: alertWhere,
        include: { facility: { select: { name: true } } },
        orderBy: { createdAt: 'desc' },
        take: 5,
      }),
      prisma.alert.count({ where: alertWhere }),
      prisma.alert.count({ where: { ...alertWhere, severity: 'CRITICAL' } }),
      prisma.alert.count({ where: { ...alertWhere, severity: 'WARNING' } }),
    ]);
    const facilityTotals = new Map();
    for (const m of measurements) {
      const entry = facilityTotals.get(m.facilityId) ?? { facilityId: m.facilityId, facilityName: m.facility.name, consumptionKwh: 0, costUsd: 0, solarKwh: 0, sourceBreakdownComplete: true };
      entry.consumptionKwh += Number(m.consumptionKwh || 0);
      entry.solarKwh += measurementSourceKwh(m).solarKwh;
      entry.sourceBreakdownComplete = entry.sourceBreakdownComplete && m.sourceBreakdownComplete;
      const rate = facilityTariffRate(m.facility, m.recordedAt);
      if (rate != null && m.sourceBreakdownComplete) entry.costUsd += measurementSourceKwh(m).gridKwh * rate;
      facilityTotals.set(m.facilityId, entry);
    }
    const facilityComparison = [...facilityTotals.values()].map((f) => ({ ...f, renewablePct: f.sourceBreakdownComplete && f.consumptionKwh ? Math.round(f.solarKwh / f.consumptionKwh * 1000) / 10 : null }));

    res.json({
      success: true,
      data: {
        filters: { facilityId, dateRange, period, source },
        facilities,
        kpis: {
          totalConsumptionKwh,
          consumptionDeltaPct: null,
          currentDemandKw,
          peakDemandKw,
          energyCostUsd,
          energyCostAvailable: Boolean(pricedMeasurementCount && !unpricedMeasurementCount),
          costDeltaPct: null,
          renewableSharePct,
          solarKwh: totalSolarKwh,
          batteryKwh: totalBatteryKwh,
          generatorKwh: totalGeneratorKwh,
          gridDependencyPct,
          gridKwh: totalGridKwh,
          unattributedKwh: totalUnattributedKwh,
          sourceBreakdownAvailable,
          sourceBreakdownComplete: completeSourceHistory,
          batteryChargePct: latestBatteryMeasurement?.batterySocPct ?? null,
          batteryStatus: latestBatteryMeasurement
            ? latestBatteryMeasurement.dataSource === 'MODELLED' ? 'Modelled from asset charge state' : 'Recorded meter value'
            : 'No battery charge reading',
          carbonEmissionsKg: completeSourceHistory ? carbonEmissionsKg : null,
          carbonDeltaPct: null,
          activeAlerts: totalActiveAlerts,
          criticalAlerts: criticalAlertsCount,
          warningAlerts: warningAlertsCount,
          efficiencyScore: null,
          efficiencyGrade: null,
          predictedConsumptionKwh: null,
          forecastConfidencePct: null,
        },
        series: {
          consumption: series,
          facilityComparison,
        },
        alerts: alerts.map((a) => ({ id: a.id, severity: a.severity.toLowerCase(), title: a.title, facilityName: a.facility?.name ?? 'Workspace', timestamp: a.createdAt })),
        dataAvailable: measurements.length > 0,
        meterDataAvailable: measurements.some((measurement) => measurement.dataSource === 'SENSOR' || measurement.dataSource === 'EXTERNAL_API'),
        modelledDataAvailable: measurements.some((measurement) => measurement.dataSource === 'MODELLED'),
        simulatedExcludedCount,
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
