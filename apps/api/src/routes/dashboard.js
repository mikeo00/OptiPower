import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, httpError } from '../lib/http.js';
import { prisma } from '../lib/prisma.js';
import { facilityScope, requireAuth, requireCsrf, requireOrganization } from '../middleware/auth.js';
import { energyBuckets, latestReadings } from '../services/energyRollup.js';
import { hourlyRate, localParts } from '../services/tariffs.js';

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

// `day` is a local calendar date, so buckets follow the facility's own days.
function bucketOf(start, timeZone, period) {
  const { day, hour } = localParts(start, timeZone);
  if (period === 'hourly') return { key: `${day} ${String(hour).padStart(2, '0')}:00`, label: `${String(hour).padStart(2, '0')}:00` };
  const date = new Date(`${day}T00:00:00Z`);
  if (period === 'monthly') return { key: day.slice(0, 7), label: date.toLocaleDateString('en', { month: 'short', year: '2-digit', timeZone: 'UTC' }) };
  if (period === 'weekly') {
    date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
    const monday = date.toISOString().slice(0, 10);
    return { key: monday, label: `Week of ${monday.slice(5)}` };
  }
  return { key: day, label: day.slice(5) };
}

const round2 = (value) => Math.round(value * 100) / 100;
const sumOf = (rows, field) => rows.reduce((sum, row) => sum + Number(row[field] || 0), 0);
const SOURCE_FIELDS = { grid: 'gridKwh', solar: 'solarKwh', battery: 'batteryKwh', generator: 'generatorKwh' };

dashboardRouter.get(
  '/overview',
  requireAuth,
  requireOrganization,
  asyncHandler(async (req, res) => {
    const parsed = overviewQuerySchema.safeParse(req.query);
    if (!parsed.success) throw httpError(400, 'INVALID_FILTERS', 'Invalid dashboard filter parameters');
    const { facilityId, dateRange, period, source } = parsed.data;
    const facilities = await prisma.facility.findMany({
      where: facilityScope(req.tenant),
      select: {
        id: true, name: true, energyTariff: true, timeZone: true, providerConnectionStatus: true,
        providerTariffPlan: { select: { offPeakRate: true, shoulderRate: true, peakRate: true, peakStartHour: true, peakEndHour: true } },
      },
      orderBy: { createdAt: 'asc' },
    });
    if (facilityId !== 'all' && !facilities.some((f) => f.id === facilityId)) {
      throw httpError(404, 'FACILITY_NOT_FOUND', 'Facility not found in this organization');
    }
    const selected = facilities.filter((facility) => facilityId === 'all' || facility.id === facilityId);
    const selectedIds = selected.map((facility) => facility.id);

    const now = new Date();
    const rangeMs = { '24h': 86400000, '7d': 7 * 86400000, '30d': 30 * 86400000, '90d': 90 * 86400000 }[dateRange];
    const since = new Date(now.getTime() - rangeMs);
    const alertWhere = {
      organizationId: req.tenant.organizationId,
      status: { not: 'RESOLVED' },
      ...(req.tenant.kind === 'PROVIDER' ? {} : { facilityId: { in: selectedIds } }),
    };
    const [rows, latest, simulatedExcludedCount, forecasts, alerts, alertCounts] = await Promise.all([
      energyBuckets({ facilityIds: selectedIds, since, until: now }),
      latestReadings(selectedIds, { since }),
      prisma.energyMeasurement.count({ where: { facilityId: { in: selectedIds }, dataSource: 'SIMULATED', recordedAt: { gte: since, lte: now } } }),
      prisma.forecastRun.findMany({
        where: { facilityId: { in: selectedIds }, granularity: 'HOURLY', status: 'COMPLETED', origin: { not: 'SIMULATED' }, createdAt: { gte: new Date(now.getTime() - 86400000) } },
        distinct: ['facilityId'],
        orderBy: { createdAt: 'desc' },
        select: { facilityId: true, points: { where: { targetAt: { gte: now } }, orderBy: { targetAt: 'asc' }, take: 24, select: { targetAt: true, predictedKwh: true } } },
      }),
      prisma.alert.findMany({ where: alertWhere, include: { facility: { select: { name: true } } }, orderBy: { createdAt: 'desc' }, take: 5 }),
      prisma.alert.groupBy({ by: ['severity'], where: alertWhere, _count: true }),
    ]);
    const facilityById = new Map(selected.map((facility) => [facility.id, facility]));

    const buckets = new Map();
    const facilityTotals = new Map();
    for (const row of rows) {
      const facility = facilityById.get(row.facilityId);
      const rate = row.purchasedKwh > 0 ? hourlyRate(facility, row.start) : 0;
      row.costUsd = rate == null || !row.sourcesComplete ? null : row.purchasedKwh * rate;
      const { key, label } = bucketOf(row.start, facility.timeZone, period);
      if (!buckets.has(key)) buckets.set(key, { label, rows: [] });
      buckets.get(key).rows.push(row);
      if (!facilityTotals.has(facility.id)) facilityTotals.set(facility.id, []);
      facilityTotals.get(facility.id).push(row);
    }
    const costOf = (list) => list.some((row) => row.costUsd == null) ? null : round2(sumOf(list, 'costUsd'));
    const predictedByKey = new Map();
    for (const { facilityId: id, points } of forecasts) {
      for (const point of points) {
        const { key, label } = bucketOf(point.targetAt, facilityById.get(id).timeZone, period);
        const entry = predictedByKey.get(key) ?? { label, kwh: 0 };
        entry.kwh += point.predictedKwh;
        predictedByKey.set(key, entry);
      }
    }
    // Forecasts belong on the chart only at the hourly scale they were made for.
    const showForecast = period === 'hourly' && source === 'all' && forecasts.length === selected.length;
    const keys = new Set([...buckets.keys(), ...(showForecast ? predictedByKey.keys() : [])]);
    const series = [...keys].sort().map((key) => {
      const list = buckets.get(key)?.rows;
      const energy = (name) => !list ? null : source === 'all' || source === name ? round2(sumOf(list, SOURCE_FIELDS[name])) : 0;
      return {
        label: buckets.get(key)?.label ?? predictedByKey.get(key).label,
        totalKwh: list ? round2(sumOf(list, SOURCE_FIELDS[source] ?? 'kwh')) : null,
        gridKwh: energy('grid'),
        solarKwh: energy('solar'),
        batteryKwh: energy('battery'),
        generatorKwh: energy('generator'),
        unattributedKwh: list ? (source === 'all' ? round2(sumOf(list, 'unattributedKwh')) : 0) : null,
        predictedKwh: showForecast && predictedByKey.has(key) ? round2(predictedByKey.get(key).kwh) : null,
        costUsd: list ? costOf(list) : null,
      };
    });
    const totalKwh = sumOf(rows, 'kwh');
    const totalGridKwh = sumOf(rows, 'gridKwh');
    const totalSolarKwh = sumOf(rows, 'solarKwh');
    const completeSourceHistory = rows.length > 0 && rows.every((row) => row.sourcesComplete);
    const energyCostUsd = rows.length ? costOf(rows) : null;
    const share = (kwh) => completeSourceHistory && totalKwh ? Math.round(kwh / totalKwh * 1000) / 10 : null;
    // Facilities peak at different times, so demand is added hour by hour before taking the peak.
    const demandByHour = new Map();
    for (const row of rows) demandByHour.set(+row.start, (demandByHour.get(+row.start) ?? 0) + row.peakKw);
    const batteryReadings = latest.filter((reading) => reading.batterySocPct != null);
    const countOf = (severity) => alertCounts.find((item) => item.severity === severity)?._count ?? 0;
    const facilityComparison = [...facilityTotals].map(([id, list]) => ({
      facilityId: id,
      facilityName: facilityById.get(id).name,
      consumptionKwh: round2(sumOf(list, 'kwh')),
      costUsd: costOf(list),
      solarKwh: round2(sumOf(list, 'solarKwh')),
      renewablePct: list.every((row) => row.sourcesComplete) && sumOf(list, 'kwh') ? Math.round(sumOf(list, 'solarKwh') / sumOf(list, 'kwh') * 1000) / 10 : null,
    }));

    res.json({
      success: true,
      data: {
        filters: { facilityId, dateRange, period, source },
        facilities: facilities.map(({ id, name }) => ({ id, name })),
        kpis: {
          totalConsumptionKwh: round2(source === 'all' ? totalKwh : sumOf(rows, SOURCE_FIELDS[source])),
          consumptionDeltaPct: null,
          currentDemandKw: latest.length ? round2(sumOf(latest, 'powerDemandKw') + sumOf(latest, 'unservedKw')) : null,
          peakDemandKw: rows.length ? round2(Math.max(...demandByHour.values())) : null,
          energyCostUsd,
          energyCostAvailable: energyCostUsd != null,
          costDeltaPct: null,
          renewableSharePct: share(totalSolarKwh),
          solarKwh: round2(totalSolarKwh),
          batteryKwh: round2(sumOf(rows, 'batteryKwh')),
          generatorKwh: round2(sumOf(rows, 'generatorKwh')),
          gridDependencyPct: share(totalGridKwh),
          gridKwh: round2(totalGridKwh),
          unattributedKwh: round2(sumOf(rows, 'unattributedKwh')),
          sourceBreakdownAvailable: rows.some((row) => row.completeCount > 0),
          sourceBreakdownComplete: completeSourceHistory,
          batteryChargePct: batteryReadings.length ? Math.round(sumOf(batteryReadings, 'batterySocPct') / batteryReadings.length * 10) / 10 : null,
          batteryStatus: !batteryReadings.length
            ? 'No battery charge reading'
            : `${batteryReadings.every((reading) => reading.dataSource === 'MODELLED') ? 'Modelled from asset charge state' : 'Recorded meter value'}${batteryReadings.length > 1 ? `, average of ${batteryReadings.length} facilities` : ''}`,
          carbonEmissionsKg: completeSourceHistory ? Math.round(totalGridKwh * 0.41) : null,
          carbonDeltaPct: null,
          activeAlerts: alertCounts.reduce((sum, item) => sum + item._count, 0),
          criticalAlerts: countOf('CRITICAL'),
          warningAlerts: countOf('WARNING'),
          efficiencyScore: null,
          efficiencyGrade: null,
          // Shown only when every selected facility has a recent hourly forecast.
          predictedConsumptionKwh: selected.length && forecasts.length === selected.length
            ? round2(forecasts.reduce((sum, run) => sum + sumOf(run.points, 'predictedKwh'), 0))
            : null,
          forecastConfidencePct: null,
        },
        series: {
          consumption: series,
          facilityComparison,
        },
        alerts: alerts.map((a) => ({ id: a.id, severity: a.severity.toLowerCase(), title: a.title, facilityName: a.facility?.name ?? 'Workspace', timestamp: a.createdAt })),
        dataAvailable: rows.length > 0,
        meterDataAvailable: rows.some((row) => row.meteredCount > 0),
        modelledDataAvailable: rows.some((row) => row.meteredCount < row.count),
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
