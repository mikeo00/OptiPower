import { prisma } from '../lib/prisma.js';
import { captureException } from '../lib/errorTracker.js';
import { logger } from '../lib/logger.js';
import { broadcastOrgEvent } from '../lib/realtime.js';
import { env } from '../config/env.js';
import { facilityScope } from '../middleware/auth.js';
import { sendAlertEmail } from './emailService.js';
import { energyBuckets } from './energyRollup.js';
import { hourlyRate, localParts } from './tariffs.js';

function round2(v) {
  return Math.round(v * 100) / 100;
}

export function toCsv(columns, rows) {
  const escape = (val) => {
    // A spreadsheet runs text that starts with these characters as a formula.
    const s = typeof val === 'string' && /^[=+\-@\t\r]/.test(val) ? `'${val}` : String(val ?? '');
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const header = columns.map(escape).join(',');
  const body = rows.map((row) => columns.map((col) => escape(row[col])).join(',')).join('\n');
  return `${header}\n${body}`;
}

// The same names as on the Reports page, for the PDF and the email.
export const SUMMARY_LABELS = {
  measurementCount: 'Saved measurements',
  totalConsumptionKwh: 'Total consumption (kWh)',
  totalCostUsd: 'Total cost (USD)',
  totalRenewableKwh: 'Solar energy (kWh)',
  totalCarbonKg: 'Carbon emissions (kg)',
  facilitiesCompared: 'Facilities compared',
  totalRuns: 'Forecast runs',
  totalForecastedKwh: 'Forecast energy (kWh)',
  totalForecastedCostUsd: 'Forecast cost (USD)',
  totalScenarios: 'Scenarios',
  totalEstimatedSavingsUsd: 'Estimated savings (USD)',
  avgPeakReductionKw: 'Average peak reduction (kW)',
};

const SOURCES = ['solarKwh', 'batteryKwh', 'generatorKwh', 'gridKwh', 'unattributedKwh', 'purchasedKwh'];

function totals(rows) {
  const total = { count: 0, kwh: 0, costUsd: 0, sourcesComplete: true, peakKw: 0, ...Object.fromEntries(SOURCES.map((field) => [field, 0])) };
  // Facilities peak at different times, so demand is added hour by hour before taking the peak.
  const demand = new Map();
  for (const row of rows) {
    total.count += row.count;
    total.kwh += row.kwh;
    for (const field of SOURCES) total[field] += row[field];
    // An unknown price or source makes the total cost unknown, not lower.
    total.costUsd = total.costUsd == null || row.costUsd == null ? null : total.costUsd + row.costUsd;
    total.sourcesComplete &&= row.sourcesComplete;
    demand.set(+row.start, (demand.get(+row.start) ?? 0) + row.peakKw);
  }
  total.peakKw = Math.max(0, ...demand.values());
  return total;
}

function energyColumns(total) {
  return {
    'Consumption kWh': round2(total.kwh),
    'Solar kWh': round2(total.solarKwh),
    'Battery kWh': round2(total.batteryKwh),
    'Generator kWh': round2(total.generatorKwh),
    'Grid kWh': round2(total.gridKwh),
    'Unallocated kWh': round2(total.unattributedKwh),
    'Purchased kWh': total.sourcesComplete ? round2(total.purchasedKwh) : 'N/A',
    'Est Cost USD': total.costUsd == null ? 'N/A' : round2(total.costUsd),
    'Carbon kgCO2e': total.sourcesComplete ? round2(total.gridKwh * 0.41) : 'N/A',
    'Peak Demand kW': round2(total.peakKw),
  };
}

const orNull = (value) => value === 'N/A' ? null : value;

function groupRows(rows, keyOf) {
  const groups = new Map();
  for (const row of rows) {
    const key = keyOf(row);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return groups;
}

export async function executeReportJob(reportId, { app, recipientEmail } = {}) {
  const report = await prisma.report.findUnique({ where: { id: reportId }, include: { organization: { select: { kind: true } } } });
  if (!report) return null;

  await prisma.report.update({
    where: { id: report.id },
    data: { status: 'RUNNING', startedAt: new Date(), errorMessage: null },
  });

  try {
    const facilities = await prisma.facility.findMany({
      where: {
        ...facilityScope({ organizationId: report.organizationId, kind: report.organization.kind }),
        ...(report.facilityId ? { id: report.facilityId } : {}),
      },
      include: { providerTariffPlan: true },
      orderBy: { name: 'asc' },
    });
    const facilityMap = new Map(facilities.map((f) => [f.id, f]));
    const facilityIds = facilities.map((f) => f.id);
    const loadHours = async () => (await energyBuckets({ facilityIds, since: report.startDate, until: report.endDate })).map((row) => {
      const rate = row.purchasedKwh > 0 ? hourlyRate(facilityMap.get(row.facilityId), row.start) : 0;
      return { ...row, costUsd: rate == null || !row.sourcesComplete ? null : row.purchasedKwh * rate };
    });

    let summary = {};
    let chartData = [];
    let rows = [];
    let columns = [];

    if (report.reportType === 'FORECASTING') {
      const runs = await prisma.forecastRun.findMany({
        where: {
          facilityId: { in: facilityIds },
          origin: { not: 'SIMULATED' },
          status: 'COMPLETED',
          createdAt: { gte: report.startDate, lte: report.endDate },
        },
        include: { facility: { select: { name: true } } },
        orderBy: { createdAt: 'desc' },
        take: 50,
      });

      columns = ['Facility', 'Algorithm', 'Origin', 'Granularity', 'Total kWh', 'Peak kW', 'Cost USD', 'MAPE %'];
      rows = runs.map((r) => ({
        Facility: r.facility?.name ?? '—',
        Algorithm: r.algorithm,
        Origin: r.origin,
        Granularity: r.granularity,
        'Total kWh': r.forecastedTotalKwh ?? 0,
        'Peak kW': r.forecastedPeakKw ?? 0,
        'Cost USD': r.forecastedCostUsd ?? 0,
        'MAPE %': r.mapePct ?? 'N/A',
      }));
      chartData = runs.slice(0, 12).map((r) => ({
        label: r.facility?.name ?? r.id.slice(0, 6),
        value: r.forecastedTotalKwh ?? 0,
        secondary: r.forecastedCostUsd ?? 0,
      }));
      summary = {
        totalRuns: runs.length,
        totalForecastedKwh: round2(runs.reduce((s, r) => s + Number(r.forecastedTotalKwh || 0), 0)),
        totalForecastedCostUsd: round2(runs.reduce((s, r) => s + Number(r.forecastedCostUsd || 0), 0)),
      };
    } else if (report.reportType === 'OPTIMIZATION') {
      const allRuns = await prisma.optimizationRun.findMany({
        where: {
          organizationId: report.organizationId,
          facilityId: { in: facilityIds },
          status: 'COMPLETED',
          createdAt: { gte: report.startDate, lte: report.endDate },
        },
        include: { facility: { select: { name: true } } },
        orderBy: { createdAt: 'desc' },
        take: 100,
      });
      const runs = allRuns.filter((r) => r.assumptions?.simulationMode !== true).slice(0, 50);

      columns = ['Facility', 'Scenario', 'Objective', 'Baseline USD', 'Optimized USD', 'Savings USD', 'Peak Reduction kW'];
      rows = runs.map((r) => ({
        Facility: r.facility?.name ?? '—',
        Scenario: r.name,
        Objective: r.objective,
        'Baseline USD': r.baselineCostUsd ?? 'N/A',
        'Optimized USD': r.optimizedCostUsd ?? 'N/A',
        'Savings USD': r.estimatedSavingsUsd ?? 'N/A',
        'Peak Reduction kW': r.peakReductionKw ?? 0,
      }));
      chartData = runs.slice(0, 12).map((r) => ({
        label: r.name.slice(0, 18),
        value: r.estimatedSavingsUsd ?? 0,
        secondary: r.peakReductionKw ?? 0,
      }));
      summary = {
        totalScenarios: runs.length,
        totalEstimatedSavingsUsd: round2(runs.reduce((s, r) => s + Number(r.estimatedSavingsUsd || 0), 0)),
        avgPeakReductionKw: runs.length
          ? round2(runs.reduce((s, r) => s + Number(r.peakReductionKw || 0), 0) / runs.length)
          : 0,
      };
    } else if (report.reportType === 'FACILITY_COMPARISON') {
      const byFacility = groupRows(await loadHours(), (row) => row.facilityId);
      columns = ['Facility', 'Measurements', ...Object.keys(energyColumns(totals([])))];
      rows = facilities.map((facility) => {
        const total = totals(byFacility.get(facility.id) ?? []);
        return { Facility: facility.name, Measurements: total.count, ...energyColumns(total) };
      });
      chartData = rows.map((r) => ({ label: r.Facility, value: r['Consumption kWh'], secondary: orNull(r['Est Cost USD']) }));
      summary = {
        facilitiesCompared: rows.length,
        totalConsumptionKwh: round2(rows.reduce((s, r) => s + r['Consumption kWh'], 0)),
        totalCostUsd: rows.every((r) => r['Est Cost USD'] !== 'N/A') ? round2(rows.reduce((s, r) => s + r['Est Cost USD'], 0)) : null,
      };
    } else {
      // ENERGY_CONSUMPTION, ENERGY_COST, RENEWABLE_ENERGY, CARBON_EMISSIONS by the facility's local day
      const hours = await loadHours();
      const byDay = groupRows(hours, (row) => localParts(row.start, facilityMap.get(row.facilityId).timeZone).day);
      columns = ['Date', ...Object.keys(energyColumns(totals([])))];
      rows = [...byDay].sort(([a], [b]) => a.localeCompare(b)).map(([day, list]) => ({ Date: day, ...energyColumns(totals(list)) }));
      const chartColumn = {
        ENERGY_COST: 'Est Cost USD',
        RENEWABLE_ENERGY: 'Solar kWh',
        CARBON_EMISSIONS: 'Carbon kgCO2e',
      }[report.reportType] ?? 'Consumption kWh';
      chartData = rows.map((r) => ({ label: r.Date, value: orNull(r[chartColumn]), secondary: r['Peak Demand kW'] }));
      const total = totals(hours);
      summary = {
        measurementCount: total.count,
        totalConsumptionKwh: round2(total.kwh),
        totalCostUsd: total.costUsd == null ? null : round2(total.costUsd),
        totalRenewableKwh: round2(total.solarKwh),
        totalCarbonKg: total.sourcesComplete ? round2(total.gridKwh * 0.41) : null,
      };
    }

    const csvContent = toCsv(columns, rows);
    const updated = await prisma.report.update({
      where: { id: report.id },
      data: {
        status: 'COMPLETED',
        summary,
        chartData,
        rows,
        csvContent,
        completedAt: new Date(),
      },
      include: { facility: { select: { id: true, name: true } } },
    });

    broadcastOrgEvent(app, report.organizationId, 'report:completed', {
      id: updated.id,
      title: updated.title,
      reportType: updated.reportType,
    });
    if (recipientEmail) {
      const delivery = await sendAlertEmail({
        to: recipientEmail,
        subject: `OptiPower report ready: ${updated.title}`,
        text: [
          `${updated.title} (${updated.facility?.name ?? 'All facilities'})`,
          ...Object.entries(summary).map(([key, value]) => `${SUMMARY_LABELS[key] ?? key}: ${value ?? 'N/A'}`),
          `Open it at ${env.WEB_ORIGIN}/reports`,
        ].join('\n'),
      });
      if (delivery.status !== 'SENT') logger.warn({ reportId: updated.id, ...delivery }, 'Scheduled report email was not sent');
    }
    return updated;
  } catch (err) {
    captureException(err, { reportId: report.id }, 'Report generation failed');
    await prisma.report.update({
      where: { id: report.id },
      data: {
        status: 'FAILED',
        errorMessage: err.message || 'Report generation failed',
        completedAt: new Date(),
      },
    });
    return null;
  }
}
