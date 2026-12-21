import { prisma } from '../lib/prisma.js';
import { logger } from '../lib/logger.js';
import { broadcastOrgEvent } from '../lib/realtime.js';
import { parseTariffRate } from './forecastingEngine.js';
import { measurementSourceKwh } from './sourceAttribution.js';

function round2(v) {
  return Math.round(v * 100) / 100;
}

function toCsv(columns, rows) {
  const escape = (val) => {
    const s = String(val ?? '');
    return s.includes(',') || s.includes('"') || s.includes('\n') ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const header = columns.map(escape).join(',');
  const body = rows.map((row) => columns.map((col) => escape(row[col])).join(',')).join('\n');
  return `${header}\n${body}`;
}

export async function executeReportJob(reportId, { app } = {}) {
  const report = await prisma.report.findUnique({ where: { id: reportId } });
  if (!report) return null;

  await prisma.report.update({
    where: { id: report.id },
    data: { status: 'RUNNING', startedAt: new Date(), errorMessage: null },
  });

  try {
    const facilities = await prisma.facility.findMany({
      where: {
        organizationId: report.organizationId,
        ...(report.facilityId ? { id: report.facilityId } : {}),
      },
      orderBy: { name: 'asc' },
    });
    const facilityMap = new Map(facilities.map((f) => [f.id, f]));

    const measurements = await prisma.energyMeasurement.findMany({
      where: {
        organizationId: report.organizationId,
        dataSource: { not: 'SIMULATED' },
        ...(report.facilityId ? { facilityId: report.facilityId } : {}),
        recordedAt: { gte: report.startDate, lte: report.endDate },
      },
      orderBy: { recordedAt: 'asc' },
      take: 5000,
    });

    let summary = {};
    let chartData = [];
    let rows = [];
    let columns = [];

    if (report.reportType === 'FORECASTING') {
      const runs = await prisma.forecastRun.findMany({
        where: {
          organizationId: report.organizationId,
          origin: { not: 'SIMULATED' },
          ...(report.facilityId ? { facilityId: report.facilityId } : {}),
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
          ...(report.facilityId ? { facilityId: report.facilityId } : {}),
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
        'Baseline USD': r.baselineCostUsd ?? 0,
        'Optimized USD': r.optimizedCostUsd ?? 0,
        'Savings USD': r.estimatedSavingsUsd ?? 0,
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
      const byFacility = new Map();
      for (const f of facilities) {
        byFacility.set(f.id, {
          facility: f.name,
          tariff: parseTariffRate(f.energyTariff),
          kwh: 0,
          renewableKwh: 0,
          batteryKwh: 0,
          generatorKwh: 0,
          gridImportKwh: 0,
          unattributedKwh: 0,
          gridCostUsd: 0,
          gridCostComplete: true,
          peakKw: 0,
          count: 0,
        });
      }
      for (const m of measurements) {
        const entry = byFacility.get(m.facilityId);
        if (!entry) continue;
        entry.kwh += Number(m.consumptionKwh || 0);
        const sources = measurementSourceKwh(m);
        entry.renewableKwh += sources.solarKwh;
        entry.batteryKwh += sources.batteryKwh;
        entry.generatorKwh += sources.generatorKwh;
        entry.gridImportKwh += sources.gridKwh;
        entry.unattributedKwh += sources.unattributedKwh;
        if (m.sourceBreakdownComplete && entry.tariff != null) entry.gridCostUsd += sources.gridKwh * entry.tariff;
        else entry.gridCostComplete = false;
        entry.peakKw = Math.max(entry.peakKw, Number(m.powerDemandKw || 0) + Number(m.unservedKw || 0));
        entry.count += 1;
      }

      columns = ['Facility', 'Measurements', 'Consumption kWh', 'Solar kWh', 'Battery kWh', 'Generator kWh', 'Grid kWh', 'Unallocated kWh', 'Est Grid Cost USD', 'Peak Demand kW', 'Carbon kgCO2e'];
      rows = [...byFacility.values()].map((e) => ({
        Facility: e.facility,
        Measurements: e.count,
        'Consumption kWh': round2(e.kwh),
        'Solar kWh': round2(e.renewableKwh),
        'Battery kWh': round2(e.batteryKwh),
        'Generator kWh': round2(e.generatorKwh),
        'Grid kWh': round2(e.gridImportKwh),
        'Unallocated kWh': round2(e.unattributedKwh),
        'Est Grid Cost USD': e.gridCostComplete ? round2(e.gridCostUsd) : 'N/A',
        'Peak Demand kW': round2(e.peakKw),
        'Carbon kgCO2e': e.gridCostComplete ? round2(e.gridImportKwh * 0.41) : 'N/A',
      }));
      chartData = rows.map((r) => ({
        label: r.Facility,
        value: r['Consumption kWh'],
        secondary: r['Est Grid Cost USD'] === 'N/A' ? null : r['Est Grid Cost USD'],
      }));
      summary = {
        facilitiesCompared: rows.length,
        totalConsumptionKwh: round2(rows.reduce((s, r) => s + r['Consumption kWh'], 0)),
        totalGridCostUsd: rows.every((r) => r['Est Grid Cost USD'] !== 'N/A')
          ? round2(rows.reduce((s, r) => s + r['Est Grid Cost USD'], 0))
          : null,
      };
    } else {
      // ENERGY_CONSUMPTION, ENERGY_COST, RENEWABLE_ENERGY, CARBON_EMISSIONS aggregated by day
      const byDay = new Map();
      for (const m of measurements) {
        const day = new Date(m.recordedAt).toISOString().slice(0, 10);
        const fac = facilityMap.get(m.facilityId);
        const tariff = parseTariffRate(fac?.energyTariff);
        const entry = byDay.get(day) ?? {
          day,
          consumptionKwh: 0,
          costUsd: 0,
          gridCostComplete: true,
          renewableKwh: 0,
          gridImportKwh: 0,
          batteryKwh: 0,
          generatorKwh: 0,
          unattributedKwh: 0,
          carbonKg: 0,
          peakKw: 0,
        };
        const kwh = Number(m.consumptionKwh || 0);
        const sources = measurementSourceKwh(m);
        entry.consumptionKwh += kwh;
        if (m.sourceBreakdownComplete && tariff != null) entry.costUsd += sources.gridKwh * tariff;
        else entry.gridCostComplete = false;
        entry.renewableKwh += sources.solarKwh;
        entry.batteryKwh += sources.batteryKwh;
        entry.generatorKwh += sources.generatorKwh;
        entry.gridImportKwh += sources.gridKwh;
        entry.unattributedKwh += sources.unattributedKwh;
        if (m.sourceBreakdownComplete) entry.carbonKg += sources.gridKwh * 0.41;
        entry.peakKw = Math.max(entry.peakKw, Number(m.powerDemandKw || 0) + Number(m.unservedKw || 0));
        byDay.set(day, entry);
      }

      const days = [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day));
      columns = ['Date', 'Consumption kWh', 'Solar kWh', 'Battery kWh', 'Generator kWh', 'Grid kWh', 'Unallocated kWh', 'Est Grid Cost USD', 'Carbon kgCO2e', 'Peak kW'];
      rows = days.map((d) => ({
        Date: d.day,
        'Consumption kWh': round2(d.consumptionKwh),
        'Solar kWh': round2(d.renewableKwh),
        'Battery kWh': round2(d.batteryKwh),
        'Generator kWh': round2(d.generatorKwh),
        'Grid kWh': round2(d.gridImportKwh),
        'Unallocated kWh': round2(d.unattributedKwh),
        'Est Grid Cost USD': d.gridCostComplete ? round2(d.costUsd) : 'N/A',
        'Carbon kgCO2e': d.gridCostComplete ? round2(d.carbonKg) : 'N/A',
        'Peak kW': round2(d.peakKw),
      }));

      chartData = days.map((d) => ({
        label: d.day,
        value:
          report.reportType === 'ENERGY_COST'
                ? (d.gridCostComplete ? round2(d.costUsd) : 0)
            : report.reportType === 'RENEWABLE_ENERGY'
              ? round2(d.renewableKwh)
              : report.reportType === 'CARBON_EMISSIONS'
                ? round2(d.carbonKg)
                : round2(d.consumptionKwh),
        secondary: round2(d.peakKw),
      }));

      summary = {
        measurementCount: measurements.length,
        totalConsumptionKwh: round2(days.reduce((s, d) => s + d.consumptionKwh, 0)),
        totalCostUsd: round2(days.reduce((s, d) => s + d.costUsd, 0)),
        totalRenewableKwh: round2(days.reduce((s, d) => s + d.renewableKwh, 0)),
        totalCarbonKg: round2(days.reduce((s, d) => s + d.carbonKg, 0)),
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
    return updated;
  } catch (err) {
    logger.error({ err, reportId: report.id }, 'Report generation failed');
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
