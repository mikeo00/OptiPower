import { prisma } from '../lib/prisma.js';
import { logger } from '../lib/logger.js';
import { broadcastOrgEvent } from '../lib/realtime.js';

export function parseTariffRate(energyTariff = '') {
  const match = String(energyTariff).match(/\$?\s*(\d+(?:\.\d+)?)\s*\/\s*kWh/i);
  return match ? Number(match[1]) : 0.14;
}

function round2(value) {
  return Math.round(value * 100) / 100;
}

function getBucketKey(date, granularity) {
  const d = new Date(date);
  if (granularity === 'DAILY') {
    d.setUTCHours(0, 0, 0, 0);
  } else {
    d.setUTCMinutes(0, 0, 0);
  }
  return d.toISOString();
}

function stepDate(baseDate, steps, granularity) {
  const d = new Date(baseDate);
  if (granularity === 'DAILY') {
    d.setUTCDate(d.getUTCDate() + steps);
  } else {
    d.setUTCHours(d.getUTCHours() + steps);
  }
  return d;
}

function diurnalFactor(date, granularity) {
  if (granularity === 'DAILY') {
    const day = date.getUTCDay();
    return day === 0 || day === 6 ? 0.84 : 1.05;
  }
  const hour = date.getUTCHours();
  if (hour >= 8 && hour <= 18) return 1.18;
  if (hour >= 19 && hour <= 22) return 1.04;
  return 0.76;
}

export function aggregateMeasurements(measurements, granularity) {
  const buckets = new Map();
  for (const m of measurements) {
    const key = getBucketKey(m.recordedAt, granularity);
    const existing = buckets.get(key) ?? {
      timestamp: key,
      consumptionKwh: 0,
      demandSum: 0,
      count: 0,
      sources: new Set(),
    };
    existing.consumptionKwh += Number(m.consumptionKwh || 0);
    existing.demandSum += Number(m.powerDemandKw || 0);
    existing.count += 1;
    existing.sources.add(m.dataSource);
    buckets.set(key, existing);
  }

  return [...buckets.values()]
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp))
    .map((b) => ({
      timestamp: b.timestamp,
      actualKwh: round2(b.consumptionKwh),
      actualDemandKw: round2(b.demandSum / Math.max(1, b.count)),
      sources: [...b.sources],
    }));
}

function computeErrors(actuals, predictions) {
  if (!actuals.length || actuals.length !== predictions.length) {
    return { maeKwh: null, mapePct: null, rmseKwh: null };
  }
  let absSum = 0;
  let pctSum = 0;
  let pctCount = 0;
  let sqSum = 0;

  for (let i = 0; i < actuals.length; i += 1) {
    const actual = actuals[i];
    const pred = predictions[i];
    const err = Math.abs(actual - pred);
    absSum += err;
    sqSum += err * err;
    if (actual > 0.01) {
      pctSum += (err / actual) * 100;
      pctCount += 1;
    }
  }

  return {
    maeKwh: round2(absSum / actuals.length),
    mapePct: pctCount ? round2(pctSum / pctCount) : null,
    rmseKwh: round2(Math.sqrt(sqSum / actuals.length)),
  };
}

function runSimulatedProfile({ facility, granularity, horizonCount, startAfter }) {
  const area = Math.max(500, Number(facility.buildingAreaSqm || 2500));
  const baseKw = (area / 2500) * 125;
  const hoursPerBucket = granularity === 'DAILY' ? 24 : 1;
  const points = [];

  for (let h = 1; h <= horizonCount; h += 1) {
    const targetAt = stepDate(startAfter, h, granularity);
    const factor = diurnalFactor(targetAt, granularity);
    const predictedDemandKw = round2(baseKw * factor);
    const predictedKwh = round2(predictedDemandKw * hoursPerBucket);
    const spread = Math.min(0.28, 0.1 + h * 0.006);
    points.push({
      targetAt,
      predictedKwh,
      predictedDemandKw,
      lowerBoundKwh: round2(Math.max(0, predictedKwh * (1 - spread))),
      upperBoundKwh: round2(predictedKwh * (1 + spread)),
    });
  }

  return {
    origin: 'SIMULATED',
    points,
    residualStdKwh: null,
    note: 'Generated from facility area and operating profile because historical telemetry is insufficient.',
  };
}

function runSeasonalMovingAverage({ history, granularity, horizonCount, startAfter }) {
  const windowSize = granularity === 'DAILY' ? 7 : 24;
  const recent = history.slice(-windowSize);
  const meanKwh = recent.reduce((sum, p) => sum + p.actualKwh, 0) / recent.length;
  const meanDemandKw = recent.reduce((sum, p) => sum + p.actualDemandKw, 0) / recent.length;

  const variance = recent.reduce((sum, p) => sum + (p.actualKwh - meanKwh) ** 2, 0) / Math.max(1, recent.length);
  const stdKwh = Math.max(meanKwh * 0.08, Math.sqrt(variance));

  const bySlot = new Map();
  for (const item of history) {
    const d = new Date(item.timestamp);
    const slot = granularity === 'DAILY' ? d.getUTCDay() : d.getUTCHours();
    const list = bySlot.get(slot) ?? [];
    list.push(item);
    bySlot.set(slot, list);
  }

  const points = [];
  for (let h = 1; h <= horizonCount; h += 1) {
    const targetAt = stepDate(startAfter, h, granularity);
    const slot = granularity === 'DAILY' ? targetAt.getUTCDay() : targetAt.getUTCHours();
    const slotItems = bySlot.get(slot);
    const predictedKwh = slotItems?.length
      ? round2(slotItems.reduce((s, x) => s + x.actualKwh, 0) / slotItems.length)
      : round2(meanKwh * diurnalFactor(targetAt, granularity));
    const predictedDemandKw = slotItems?.length
      ? round2(slotItems.reduce((s, x) => s + x.actualDemandKw, 0) / slotItems.length)
      : round2(meanDemandKw * diurnalFactor(targetAt, granularity));
    const margin = 1.64 * stdKwh * (1 + h * 0.015);
    points.push({
      targetAt,
      predictedKwh,
      predictedDemandKw,
      lowerBoundKwh: round2(Math.max(0, predictedKwh - margin)),
      upperBoundKwh: round2(predictedKwh + margin),
    });
  }

  return {
    origin: 'BASELINE',
    points,
    residualStdKwh: round2(stdKwh),
    note: 'Seasonal moving-average baseline computed from historical facility measurements.',
  };
}

function runExponentialSmoothing({ history, granularity, horizonCount, startAfter }) {
  const alpha = 0.42;
  const beta = 0.15;
  let level = history[0].actualKwh;
  let trend = history.length > 1 ? history[1].actualKwh - history[0].actualKwh : 0;
  let demandLevel = history[0].actualDemandKw;

  const residuals = [];
  for (let i = 1; i < history.length; i += 1) {
    const forecast = level + trend;
    const actual = history[i].actualKwh;
    residuals.push(actual - forecast);
    const prevLevel = level;
    level = alpha * actual + (1 - alpha) * (level + trend);
    trend = beta * (level - prevLevel) + (1 - beta) * trend;
    demandLevel = alpha * history[i].actualDemandKw + (1 - alpha) * demandLevel;
  }

  const rmse = residuals.length
    ? Math.sqrt(residuals.reduce((s, r) => s + r * r, 0) / residuals.length)
    : level * 0.1;
  const stdKwh = Math.max(level * 0.06, rmse);

  const points = [];
  for (let h = 1; h <= horizonCount; h += 1) {
    const targetAt = stepDate(startAfter, h, granularity);
    const seasonal = diurnalFactor(targetAt, granularity);
    const dampedTrend = trend * Math.min(h, 6) * 0.35;
    const predictedKwh = round2(Math.max(0, (level + dampedTrend) * seasonal));
    const predictedDemandKw = round2(Math.max(0, demandLevel * seasonal));
    const margin = 1.96 * stdKwh * Math.sqrt(1 + h * 0.04);
    points.push({
      targetAt,
      predictedKwh,
      predictedDemandKw,
      lowerBoundKwh: round2(Math.max(0, predictedKwh - margin)),
      upperBoundKwh: round2(predictedKwh + margin),
    });
  }

  return {
    origin: 'MODEL',
    points,
    residualStdKwh: round2(stdKwh),
    note: 'Double exponential smoothing (Holt trend + diurnal seasonality) trained on historical measurements.',
  };
}

export const FORECAST_ALGORITHMS = {
  SEASONAL_MOVING_AVG: {
    id: 'SEASONAL_MOVING_AVG',
    label: 'Seasonal Moving Average (Baseline)',
    origin: 'BASELINE',
    minBuckets: 3,
    run: runSeasonalMovingAverage,
  },
  EXPONENTIAL_SMOOTHING: {
    id: 'EXPONENTIAL_SMOOTHING',
    label: 'Double Exponential Smoothing (Model)',
    origin: 'MODEL',
    minBuckets: 4,
    run: runExponentialSmoothing,
  },
  SIMULATED_PROFILE: {
    id: 'SIMULATED_PROFILE',
    label: 'Facility Profile Simulation',
    origin: 'SIMULATED',
    minBuckets: 0,
    run: runSimulatedProfile,
  },
};

export async function executeForecastRun(forecastRunId, { app } = {}) {
  const run = await prisma.forecastRun.findUnique({
    where: { id: forecastRunId },
    include: { facility: true },
  });
  if (!run) return null;

  await prisma.forecastRun.update({
    where: { id: run.id },
    data: { status: 'RUNNING', startedAt: new Date(), errorMessage: null },
  });

  try {
    const lookbackDays = run.granularity === 'DAILY' ? 90 : 30;
    const since = new Date(Date.now() - lookbackDays * 24 * 60 * 60 * 1000);
    const measurements = await prisma.energyMeasurement.findMany({
      where: {
        organizationId: run.organizationId,
        facilityId: run.facilityId,
        recordedAt: { gte: since },
      },
      orderBy: { recordedAt: 'asc' },
      take: 2000,
    });

    const history = aggregateMeasurements(measurements, run.granularity);
    const requestedAlgo = FORECAST_ALGORITHMS[run.algorithm] ?? FORECAST_ALGORITHMS.SEASONAL_MOVING_AVG;
    const useSimulated = history.length < requestedAlgo.minBuckets || requestedAlgo.id === 'SIMULATED_PROFILE';
    const activeAlgo = useSimulated ? FORECAST_ALGORITHMS.SIMULATED_PROFILE : requestedAlgo;

    const startAfter = history.length
      ? new Date(history[history.length - 1].timestamp)
      : new Date(getBucketKey(new Date(), run.granularity));

    const result = activeAlgo.run({
      facility: run.facility,
      history,
      granularity: run.granularity,
      horizonCount: run.horizonCount,
      startAfter,
    });

    // Rolling backtest on the tail of history when enough buckets exist
    let errorMetrics = { maeKwh: null, mapePct: null, rmseKwh: null };
    const backtestCount = history.length >= 6 ? Math.min(6, Math.floor(history.length / 3)) : 0;
    const backtestPoints = [];
    if (backtestCount > 0 && activeAlgo.id !== 'SIMULATED_PROFILE') {
      const train = history.slice(0, history.length - backtestCount);
      const holdout = history.slice(history.length - backtestCount);
      const backtest = activeAlgo.run({
        facility: run.facility,
        history: train,
        granularity: run.granularity,
        horizonCount: backtestCount,
        startAfter: new Date(train[train.length - 1].timestamp),
      });
      errorMetrics = computeErrors(
        holdout.map((h) => h.actualKwh),
        backtest.points.map((p) => p.predictedKwh)
      );
      for (let i = 0; i < holdout.length; i += 1) {
        backtestPoints.push({
          timestamp: holdout[i].timestamp,
          actualKwh: holdout[i].actualKwh,
          predictedKwh: backtest.points[i].predictedKwh,
        });
      }
    }

    const tariffRate = parseTariffRate(run.facility.energyTariff);
    const enrichedPoints = result.points.map((pt) => ({
      forecastRunId: run.id,
      targetAt: pt.targetAt,
      predictedKwh: pt.predictedKwh,
      predictedDemandKw: pt.predictedDemandKw,
      lowerBoundKwh: pt.lowerBoundKwh,
      upperBoundKwh: pt.upperBoundKwh,
      predictedCostUsd: round2(pt.predictedKwh * tariffRate),
    }));

    const forecastedTotalKwh = round2(enrichedPoints.reduce((s, p) => s + p.predictedKwh, 0));
    const forecastedPeakKw = round2(Math.max(...enrichedPoints.map((p) => p.predictedDemandKw), 0));
    const forecastedCostUsd = round2(enrichedPoints.reduce((s, p) => s + p.predictedCostUsd, 0));

    await prisma.$transaction([
      prisma.forecastPoint.deleteMany({ where: { forecastRunId: run.id } }),
      prisma.forecastPoint.createMany({ data: enrichedPoints }),
      prisma.forecastRun.update({
        where: { id: run.id },
        data: {
          status: 'COMPLETED',
          origin: result.origin,
          algorithm: activeAlgo.id,
          forecastedPeakKw,
          forecastedTotalKwh,
          forecastedCostUsd,
          maeKwh: errorMetrics.maeKwh,
          mapePct: errorMetrics.mapePct,
          rmseKwh: errorMetrics.rmseKwh,
          historicalSeries: history.slice(-48),
          assumptions: {
            tariffRateUsdPerKwh: tariffRate,
            historicalBucketsUsed: history.length,
            fallbackApplied: useSimulated && requestedAlgo.id !== 'SIMULATED_PROFILE',
            requestedAlgorithm: requestedAlgo.id,
            note: result.note,
            backtestComparison: backtestPoints,
          },
          completedAt: new Date(),
        },
      }),
    ]);

    const completed = await prisma.forecastRun.findUnique({
      where: { id: run.id },
      include: {
        facility: { select: { id: true, name: true } },
        points: { orderBy: { targetAt: 'asc' } },
      },
    });

    broadcastOrgEvent(app, run.organizationId, 'forecast:completed', {
      id: run.id,
      facilityId: run.facilityId,
      origin: result.origin,
      algorithm: activeAlgo.id,
      forecastedTotalKwh,
      forecastedPeakKw,
    });

    return completed;
  } catch (err) {
    logger.error({ err, forecastRunId: run.id }, 'Forecast run failed');
    await prisma.forecastRun.update({
      where: { id: run.id },
      data: {
        status: 'FAILED',
        errorMessage: err.message || 'Forecast generation failed',
        completedAt: new Date(),
      },
    });
    return null;
  }
}
