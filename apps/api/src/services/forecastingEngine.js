import { prisma } from '../lib/prisma.js';
import { captureException } from '../lib/errorTracker.js';
import { broadcastOrgEvent } from '../lib/realtime.js';
import { energyBuckets } from './energyRollup.js';
import { hourlyRate, tariffRate } from './tariffs.js';

export function parseTariffRate(energyTariff = '') {
  return tariffRate(energyTariff) ?? 0.56;
}

function round2(value) {
  return Math.round(value * 100) / 100;
}

export function getBucketKey(date, granularity) {
  const d = new Date(date);
  if (granularity === 'DAILY') {
    d.setUTCHours(0, 0, 0, 0);
  } else if (granularity === 'TEN_MINUTES') {
    d.setUTCMinutes(Math.floor(d.getUTCMinutes() / 10) * 10, 0, 0);
  } else {
    d.setUTCMinutes(0, 0, 0);
  }
  return d.toISOString();
}

function stepDate(baseDate, steps, granularity) {
  const d = new Date(baseDate);
  if (granularity === 'DAILY') {
    d.setUTCDate(d.getUTCDate() + steps);
  } else if (granularity === 'TEN_MINUTES') {
    d.setUTCMinutes(d.getUTCMinutes() + steps * 10);
  } else {
    d.setUTCHours(d.getUTCHours() + steps);
  }
  return d;
}

function slotOf(date, granularity) {
  if (granularity === 'DAILY') return date.getUTCDay();
  if (granularity === 'TEN_MINUTES') return date.getUTCHours() * 6 + Math.floor(date.getUTCMinutes() / 10);
  return date.getUTCHours();
}

function meansBySlot(history, granularity) {
  const slots = new Map();
  for (const item of history) {
    const slot = slotOf(new Date(item.timestamp), granularity);
    const entry = slots.get(slot) ?? { kwh: 0, demandKw: 0, count: 0 };
    entry.kwh += item.actualKwh;
    entry.demandKw += item.actualDemandKw;
    entry.count += 1;
    slots.set(slot, entry);
  }
  return new Map([...slots].map(([slot, { kwh, demandKw, count }]) => [slot, { kwh: kwh / count, demandKw: demandKw / count, count }]));
}

// How far each hour or weekday usually sits from the average, learned from this facility.
// A slot seen only once is treated as average.
function seasonalFactors(history, granularity) {
  const meanKwh = history.reduce((sum, item) => sum + item.actualKwh, 0) / history.length;
  const slots = meansBySlot(history, granularity);
  return (date) => {
    const slot = slots.get(slotOf(date, granularity));
    return slot?.count >= 2 && meanKwh > 0 ? slot.kwh / meanKwh : 1;
  };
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
    existing.demandSum += Number(m.powerDemandKw || 0) + Number(m.unservedKw || 0);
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

// Completed buckets only: the partial total of the bucket in progress would look like a drop in use.
export async function loadHistory({ facilityId, granularity, since }) {
  const rows = await energyBuckets({
    facilityIds: [facilityId],
    since,
    until: new Date(Date.parse(getBucketKey(new Date(), granularity)) - 1),
    bucketMinutes: granularity === 'TEN_MINUTES' ? 10 : 60,
  });
  const buckets = aggregateMeasurements(rows.map((row) => ({
    recordedAt: row.start,
    consumptionKwh: row.kwh,
    powerDemandKw: row.powerDemandKw,
    unservedKw: row.unservedKw,
    dataSource: row.meteredCount ? 'SENSOR' : 'MODELLED',
  })), granularity);
  return { rows, buckets };
}

export function computeErrors(actuals, predictions) {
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

function runSeasonalMovingAverage({ history, granularity, horizonCount, startAfter }) {
  const windowSize = granularity === 'DAILY' ? 7 : granularity === 'TEN_MINUTES' ? 6 : 24;
  const recent = history.slice(-windowSize);
  const meanKwh = recent.reduce((sum, p) => sum + p.actualKwh, 0) / recent.length;
  const meanDemandKw = recent.reduce((sum, p) => sum + p.actualDemandKw, 0) / recent.length;

  const variance = recent.reduce((sum, p) => sum + (p.actualKwh - meanKwh) ** 2, 0) / Math.max(1, recent.length);
  const stdKwh = Math.max(meanKwh * 0.08, Math.sqrt(variance));

  const slots = meansBySlot(history, granularity);

  const points = [];
  for (let h = 1; h <= horizonCount; h += 1) {
    const targetAt = stepDate(startAfter, h, granularity);
    const slot = slots.get(slotOf(targetAt, granularity));
    const predictedKwh = round2(slot?.kwh ?? meanKwh);
    const predictedDemandKw = round2(slot?.demandKw ?? meanDemandKw);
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
  const factorAt = seasonalFactors(history, granularity);
  // Smooth the level without its daily or weekly pattern, then put the pattern back in the forecast.
  // A slot that is normally near zero says nothing about the level and is skipped.
  const levels = history.flatMap((item) => {
    const factor = factorAt(new Date(item.timestamp));
    return factor < 0.05 ? [] : [{ kwh: item.actualKwh / factor, demandKw: item.actualDemandKw / factor }];
  });
  let level = levels[0]?.kwh ?? 0;
  let trend = levels.length > 1 ? levels[1].kwh - levels[0].kwh : 0;
  let demandLevel = levels[0]?.demandKw ?? 0;

  const residuals = [];
  for (const item of levels.slice(1)) {
    const forecast = level + trend;
    residuals.push(item.kwh - forecast);
    const prevLevel = level;
    level = alpha * item.kwh + (1 - alpha) * forecast;
    trend = beta * (level - prevLevel) + (1 - beta) * trend;
    demandLevel = alpha * item.demandKw + (1 - alpha) * demandLevel;
  }

  const rmse = residuals.length
    ? Math.sqrt(residuals.reduce((s, r) => s + r * r, 0) / residuals.length)
    : level * 0.1;
  const stdKwh = Math.max(level * 0.06, rmse);

  const points = [];
  for (let h = 1; h <= horizonCount; h += 1) {
    const targetAt = stepDate(startAfter, h, granularity);
    const seasonal = factorAt(targetAt);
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
    note: 'Double exponential smoothing (Holt trend) with the daily or weekly pattern learned from the facility history.',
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
};

export async function executeForecastRun(forecastRunId, { app } = {}) {
  const run = await prisma.forecastRun.findUnique({
    where: { id: forecastRunId },
    include: { facility: { include: { providerTariffPlan: true } } },
  });
  if (!run) return null;

  await prisma.forecastRun.update({
    where: { id: run.id },
    data: { status: 'RUNNING', startedAt: new Date(), errorMessage: null },
  });

  try {
    const lookbackDays = run.granularity === 'DAILY' ? 90 : run.granularity === 'TEN_MINUTES' ? 7 : 30;
    const currentBucket = getBucketKey(new Date(), run.granularity);
    const since = new Date(getBucketKey(new Date(Date.now() - lookbackDays * 24 * 60 * 60 * 1000), run.granularity));
    const { rows: measurements, buckets: history } = await loadHistory({ facilityId: run.facilityId, granularity: run.granularity, since });
    const activeAlgo = FORECAST_ALGORITHMS[run.algorithm];
    if (!activeAlgo) throw new Error('This forecast algorithm is retired. Run a new baseline or smoothing forecast.');
    if (history.length < activeAlgo.minBuckets) {
      throw new Error(`Insufficient measured history: ${activeAlgo.label} requires ${activeAlgo.minBuckets} completed ${run.granularity.toLowerCase()} buckets; found ${history.length}.`);
    }

    // The day recording started is partial as well.
    if (run.granularity === 'DAILY' && history.length > activeAlgo.minBuckets && measurements[0].start.getUTCHours() > 0) history.shift();

    const startAfter = stepDate(currentBucket, -1, run.granularity);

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
    if (backtestCount > 0) {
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

    // Own solar, battery and generator energy is not billed, so only the share usually bought is priced.
    const known = measurements.filter((row) => row.sourcesComplete);
    const knownKwh = known.reduce((sum, row) => sum + row.kwh, 0);
    const purchasedShare = knownKwh > 0 ? known.reduce((sum, row) => sum + row.purchasedKwh, 0) / knownKwh : 1;
    const rateAt = (date) => hourlyRate(run.facility, date) ?? parseTariffRate(run.facility.energyTariff);
    const dayRate = Array.from({ length: 24 }, (_, hour) => rateAt(new Date(Date.UTC(2026, 0, 1, hour)))).reduce((sum, rate) => sum + rate, 0) / 24;
    const enrichedPoints = result.points.map((pt) => ({
      forecastRunId: run.id,
      ...pt,
      predictedCostUsd: round2(pt.predictedKwh * purchasedShare * (run.granularity === 'DAILY' ? dayRate : rateAt(pt.targetAt))),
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
            tariffRateUsdPerKwh: round2(dayRate),
            tariffIsDefault: hourlyRate(run.facility, new Date()) == null && tariffRate(run.facility.energyTariff) == null,
            purchasedSharePct: round2(purchasedShare * 100),
            historicalBucketsUsed: history.length,
            requestedAlgorithm: activeAlgo.id,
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
    captureException(err, { forecastRunId: run.id }, 'Forecast run failed');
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
