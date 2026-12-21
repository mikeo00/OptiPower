import { prisma } from '../lib/prisma.js';
import { logger } from '../lib/logger.js';
import { broadcastOrgEvent } from '../lib/realtime.js';

function round2(value) {
  return Math.round(value * 100) / 100;
}

function isHourInPeak(hour, startHour, endHour) {
  if (startHour <= endHour) return hour >= startHour && hour <= endHour;
  return hour >= startHour || hour <= endHour;
}

function hourlyTariff(hour, inputs) {
  if (isHourInPeak(hour, inputs.peakStartHour, inputs.peakEndHour)) return inputs.peakRate;
  if (hour >= 7 && hour <= 22) return inputs.shoulderRate;
  return inputs.offPeakRate;
}

export async function executeOptimizationRun(optimizationRunId, { app } = {}) {
  const run = await prisma.optimizationRun.findUnique({
    where: { id: optimizationRunId },
    include: {
      facility: {
        include: {
          energyAssets: true,
          providerTariffPlan: true,
        },
      },
    },
  });
  if (!run) return null;

  await prisma.optimizationRun.update({
    where: { id: run.id },
    data: { status: 'RUNNING', startedAt: new Date(), errorMessage: null },
  });

  try {
    const plan = run.facility.providerConnectionStatus === 'APPROVED' ? run.facility.providerTariffPlan : null;
    const inputs = {
      ...run.inputs,
      ...(plan && !run.inputs.overrideProviderTariff
        ? {
            offPeakRate: plan.offPeakRate,
            shoulderRate: plan.shoulderRate,
            peakRate: plan.peakRate,
            peakStartHour: plan.peakStartHour,
            peakEndHour: plan.peakEndHour,
            maxGridImportKw: Math.min(Number(run.inputs.maxGridImportKw || plan.maxGridCapacityKw), plan.maxGridCapacityKw),
          }
        : {}),
    };
    const assets = run.facility.energyAssets ?? [];

    const solarCapacityKw = assets
      .filter((a) => a.assetType === 'SOLAR_PANELS' && a.status !== 'OFFLINE' && a.status !== 'FAULT')
      .reduce((sum, a) => sum + Number(a.capacityKw || 0), 0);

    const batteries = assets.filter(
      (a) => a.assetType === 'BATTERY_STORAGE' && a.status !== 'OFFLINE' && a.status !== 'FAULT'
    );
    const installedBatteryPowerKw = batteries.reduce((sum, a) => sum + Number(a.capacityKw || 0), 0);
    const batteryModelComplete = batteries.length > 0 && batteries.every((asset) =>
      Number(asset.metadata?.energyCapacityKwh) > 0 && asset.batteryChargePct != null
    );
    const batteryEnergyKwh = batteryModelComplete
      ? batteries.reduce((sum, a) => sum + Number(a.metadata.energyCapacityKwh), 0)
      : 0;
    const batteryPowerKw = installedBatteryPowerKw > 0 && batteryModelComplete
      ? Math.min(Number(inputs.batteryChargeLimitKw ?? installedBatteryPowerKw), installedBatteryPowerKw)
      : 0;
    const batteryDischargeLimitKw = installedBatteryPowerKw > 0
      ? Math.min(Number(inputs.batteryDischargeLimitKw ?? installedBatteryPowerKw), installedBatteryPowerKw)
      : 0;
    const initialSocPct = batteryEnergyKwh > 0
      ? batteries.reduce((sum, asset) => sum + Number(asset.metadata.energyCapacityKwh) * Number(asset.batteryChargePct), 0) / batteryEnergyKwh
      : 0;

    const generators = assets.filter(
      (a) => a.assetType === 'DIESEL_GENERATOR' && a.status !== 'OFFLINE' && a.status !== 'FAULT'
    );
    const generatorMaxKw =
      inputs.generatorMaxKw ??
      generators.reduce((sum, a) => sum + Number(a.capacityKw || 0), 0);

    // Determine 24h demand profile from latest hourly forecast, recent measurements, or facility area
    const latestForecast = run.inputs.includeSimulatedData ? null : await prisma.forecastRun.findFirst({
      where: {
        organizationId: run.organizationId,
        facilityId: run.facilityId,
        granularity: 'HOURLY',
        status: 'COMPLETED',
        origin: { not: 'SIMULATED' },
      },
      orderBy: { createdAt: 'desc' },
      include: { points: { orderBy: { targetAt: 'asc' }, take: 24 } },
    });

    const recentMeasurements = await prisma.energyMeasurement.findMany({
      where: {
        organizationId: run.organizationId,
        facilityId: run.facilityId,
        dataSource: run.inputs.includeSimulatedData ? 'SIMULATED' : { not: 'SIMULATED' },
        recordedAt: { gte: new Date(Date.now() - 7 * 86400000) },
      },
      orderBy: { recordedAt: 'desc' },
      take: 48,
    });
    const hourlySamples = new Map();
    for (const measurement of recentMeasurements) {
      const hour = new Date(measurement.recordedAt).getUTCHours();
      const sample = hourlySamples.get(hour) ?? { demand: 0, solar: 0, count: 0 };
      sample.demand += Number(measurement.powerDemandKw || 0);
      sample.solar += Number(measurement.renewableKw || 0);
      sample.count += 1;
      hourlySamples.set(hour, sample);
    }
    const measuredAverageDemand = recentMeasurements.length
      ? recentMeasurements.reduce((sum, item) => sum + Number(item.powerDemandKw || 0), 0) / recentMeasurements.length
      : 0;
    const hourlySolar = Array.from({ length: 24 }, (_, hour) => {
      const sample = hourlySamples.get(hour);
      return sample?.count ? round2(sample.solar / sample.count) : 0;
    });
    const hasMeasuredSolar = hourlySolar.some((kw) => kw > 0);
    const solarForHour = (hour) => solarCapacityKw > 0
      ? Math.min(solarCapacityKw, hourlySolar[hour])
      : hourlySolar[hour];
    if ((latestForecast?.points?.length ?? 0) < 12 && recentMeasurements.length < 12) {
      const sourceLabel = run.inputs.includeSimulatedData ? 'simulated' : 'measured';
      throw new Error(`Insufficient ${sourceLabel} history: scenario analysis requires at least 12 readings in the last 7 days; found ${recentMeasurements.length}.`);
    }

    let demandSource;
    const hourlyDemand = new Array(24).fill(0);

    if (latestForecast?.points?.length >= 12) {
      demandSource = 'LATEST_FORECAST';
      for (let h = 0; h < 24; h += 1) {
        const pt = latestForecast.points[h % latestForecast.points.length];
        hourlyDemand[h] = round2(Number(pt.predictedDemandKw));
      }
    } else if (recentMeasurements.length >= 12) {
      demandSource = 'RECENT_MEASUREMENTS';
      for (let h = 0; h < 24; h += 1) {
        const sample = hourlySamples.get(h);
        hourlyDemand[h] = sample?.count ? round2(sample.demand / sample.count) : round2(measuredAverageDemand);
      }
    } else {
      throw new Error('Insufficient measured history to build a demand profile.');
    }

    const avgDemandKw = hourlyDemand.reduce((s, d) => s + d, 0) / 24;
    const peakTargetKw =
      run.objective === 'PEAK_SHAVING'
        ? Math.min(inputs.maxGridImportKw, avgDemandKw * 1.05)
        : run.objective === 'BALANCED'
          ? Math.min(inputs.maxGridImportKw, avgDemandKw * 1.15)
          : inputs.maxGridImportKw;

    // Estimate peak-hour net load so off-peak charging only buys energy it can discharge at higher rates
    let plannedPeakDischargeKwh = 0;
    for (let h = 0; h < 24; h += 1) {
      const solarH = solarForHour(h);
      const netH = Math.max(0, hourlyDemand[h] - solarH);
      if (isHourInPeak(h, inputs.peakStartHour, inputs.peakEndHour) || netH > peakTargetKw) {
        plannedPeakDischargeKwh += Math.min(batteryDischargeLimitKw, netH);
      }
    }

    let socPct = Math.min(inputs.maxBatterySocPct, Math.max(inputs.minBatterySocPct, initialSocPct));
    const schedule = [];

    let baselineCostUsd = 0;
    let optimizedCostUsd = 0;
    let baselinePeakKw = 0;
    let optimizedPeakKw = 0;
    let totalDemandKwh = 0;
    let totalSolarUsedKwh = 0;
    let batteryArbitrageSavings = 0;
    let peakShavingHours = 0;
    let generatorHours = 0;

    for (let hour = 0; hour < 24; hour += 1) {
      const demandKw = hourlyDemand[hour];
      const solarKw = solarForHour(hour);
      const rate = hourlyTariff(hour, inputs);

      const netDemandBeforeDispatch = Math.max(0, demandKw - solarKw);
      const excessSolarKw = Math.max(0, solarKw - demandKw);

      // Baseline: no smart battery dispatch, generator only covers overflow above maxGridImportKw
      const baseGenKw = round2(
        inputs.allowGenerator && generatorMaxKw > 0
          ? Math.min(generatorMaxKw, Math.max(0, netDemandBeforeDispatch - inputs.maxGridImportKw))
          : 0
      );
      const baseGridKw = round2(Math.max(0, netDemandBeforeDispatch - baseGenKw));
      const baseCost = round2(baseGridKw * rate + baseGenKw * inputs.generatorCostPerKwh);
      baselineCostUsd += baseCost;
      baselinePeakKw = Math.max(baselinePeakKw, baseGridKw);

      // Optimized dispatch
      let batteryActionKw = 0; // + = charging, - = discharging
      const currentEnergyKwh = (socPct / 100) * batteryEnergyKwh;
      const minEnergyKwh = (inputs.minBatterySocPct / 100) * batteryEnergyKwh;
      const maxEnergyKwh = (inputs.maxBatterySocPct / 100) * batteryEnergyKwh;

      const isPeak = isHourInPeak(hour, inputs.peakStartHour, inputs.peakEndHour);
      const wantsDischarge =
        (isPeak && run.objective !== 'MAXIMIZE_RENEWABLES') ||
        netDemandBeforeDispatch > peakTargetKw;

      if (excessSolarKw > 0 && currentEnergyKwh < maxEnergyKwh) {
        // Charge from excess solar first
        const maxChargePossible = Math.min(
          batteryPowerKw,
          excessSolarKw,
          maxEnergyKwh - currentEnergyKwh
        );
        batteryActionKw = round2(maxChargePossible);
      } else if (
        rate <= inputs.offPeakRate * 1.1 &&
        currentEnergyKwh < Math.min(maxEnergyKwh, minEnergyKwh + plannedPeakDischargeKwh) &&
        run.objective !== 'MAXIMIZE_RENEWABLES'
      ) {
        // Off-peak grid arbitrage charging, capped to planned peak discharge need
        const targetCapKwh = Math.min(maxEnergyKwh, minEnergyKwh + plannedPeakDischargeKwh);
        const gridHeadroom = Math.max(0, peakTargetKw - netDemandBeforeDispatch);
        const maxChargePossible = Math.min(
          batteryPowerKw,
          gridHeadroom,
          targetCapKwh - currentEnergyKwh
        );
        batteryActionKw = round2(Math.max(0, maxChargePossible));
      } else if (wantsDischarge && currentEnergyKwh > minEnergyKwh && netDemandBeforeDispatch > 0) {
        const neededKw =
          netDemandBeforeDispatch > peakTargetKw
            ? Math.max(netDemandBeforeDispatch - peakTargetKw, netDemandBeforeDispatch * 0.45)
            : netDemandBeforeDispatch * 0.65;
        const maxDischargePossible = Math.min(
          batteryDischargeLimitKw,
          neededKw,
          currentEnergyKwh - minEnergyKwh
        );
        batteryActionKw = -round2(maxDischargePossible);
        if (netDemandBeforeDispatch > peakTargetKw) peakShavingHours += 1;
      }

      const nextEnergyKwh = Math.min(maxEnergyKwh, Math.max(minEnergyKwh, currentEnergyKwh + batteryActionKw));
      socPct = batteryEnergyKwh > 0 ? round2((nextEnergyKwh / batteryEnergyKwh) * 100) : 0;

      const remainingLoadKw = Math.max(0, netDemandBeforeDispatch + batteryActionKw);
      let optGenKw = 0;
      let optGridKw = remainingLoadKw;

      const shouldRunGenForPrice =
        inputs.allowGenerator && generatorMaxKw > 0 && rate > inputs.generatorCostPerKwh;
      const shouldRunGenForCap =
        inputs.allowGenerator && generatorMaxKw > 0 && remainingLoadKw > inputs.maxGridImportKw;

      if (shouldRunGenForCap) {
        optGenKw = round2(Math.min(generatorMaxKw, remainingLoadKw - inputs.maxGridImportKw));
        optGridKw = round2(Math.max(0, remainingLoadKw - optGenKw));
        generatorHours += 1;
      } else if (shouldRunGenForPrice && remainingLoadKw > 0) {
        optGenKw = round2(Math.min(generatorMaxKw, remainingLoadKw));
        optGridKw = round2(Math.max(0, remainingLoadKw - optGenKw));
        generatorHours += 1;
      } else {
        optGridKw = round2(remainingLoadKw);
      }

      const optCost = round2(optGridKw * rate + optGenKw * inputs.generatorCostPerKwh);
      optimizedCostUsd += optCost;
      optimizedPeakKw = Math.max(optimizedPeakKw, optGridKw);

      if (batteryActionKw < 0) {
        batteryArbitrageSavings += Math.max(0, baseCost - optCost);
      }

      totalDemandKwh += demandKw;
      totalSolarUsedKwh += Math.min(demandKw + Math.max(0, batteryActionKw), solarKw);

      schedule.push({
        hour,
        label: `${String(hour).padStart(2, '0')}:00`,
        demandKw,
        solarKw,
        tariffRate: rate,
        baselineGridKw: baseGridKw,
        optimizedGridKw: optGridKw,
        batteryActionKw,
        batterySocPct: socPct,
        generatorKw: optGenKw,
        baselineCostUsd: baseCost,
        optimizedCostUsd: optCost,
      });
    }

    baselineCostUsd = round2(baselineCostUsd);
    optimizedCostUsd = round2(optimizedCostUsd);
    const estimatedSavingsUsd = round2(Math.max(0, baselineCostUsd - optimizedCostUsd));
    const estimatedSavingsPct =
      baselineCostUsd > 0 ? round2((estimatedSavingsUsd / baselineCostUsd) * 100) : 0;
    baselinePeakKw = round2(baselinePeakKw);
    optimizedPeakKw = round2(optimizedPeakKw);
    const peakReductionKw = round2(Math.max(0, baselinePeakKw - optimizedPeakKw));
    const renewableUtilizationPct =
      totalDemandKwh > 0 ? round2(Math.min(100, (totalSolarUsedKwh / totalDemandKwh) * 100)) : 0;

    const recommendations = [
      {
        organizationId: run.organizationId,
        optimizationRunId: run.id,
        category: 'BATTERY_ARBITRAGE',
        title: `Shift battery charging to off-peak hours ($${inputs.offPeakRate}/kWh)`,
        rationale: `Charge battery storage during low-tariff overnight windows and discharge during peak hours (${String(inputs.peakStartHour).padStart(2, '0')}:00–${String(inputs.peakEndHour).padStart(2, '0')}:00 at $${inputs.peakRate}/kWh) while keeping SoC between ${inputs.minBatterySocPct}% and ${inputs.maxBatterySocPct}%.`,
        estimatedSavingsUsd: round2(Math.max(estimatedSavingsUsd * 0.6, batteryArbitrageSavings)),
        peakImpactKw: round2(peakReductionKw * 0.65),
      },
      {
        organizationId: run.organizationId,
        optimizationRunId: run.id,
        category: 'PEAK_SHAVING',
        title: `Cap grid import near ${round2(peakTargetKw)} kW during demand peaks`,
        rationale: `Targeted battery discharge across ${peakShavingHours || 3} high-load hours reduces peak grid draw from ${baselinePeakKw} kW to ${optimizedPeakKw} kW without interrupting facility operations.`,
        estimatedSavingsUsd: round2(estimatedSavingsUsd * 0.25),
        peakImpactKw: peakReductionKw,
      },
      {
        organizationId: run.organizationId,
        optimizationRunId: run.id,
        category: hasMeasuredSolar ? 'RENEWABLE_SELF_CONSUMPTION' : 'GENERATOR_DISPATCH',
        title:
          hasMeasuredSolar
            ? 'Review measured on-site renewable use'
            : `Restrict diesel generator to ${generatorHours} high-price/cap-overflow hours`,
        rationale:
          hasMeasuredSolar
            ? `Recorded on-site renewable generation contributes to ${renewableUtilizationPct}% of the modeled load in this scenario.`
            : `Generator dispatch is constrained to periods where grid import exceeds ${inputs.maxGridImportKw} kW or utility tariffs exceed $${inputs.generatorCostPerKwh}/kWh.`,
        estimatedSavingsUsd: round2(estimatedSavingsUsd * 0.15),
        peakImpactKw: round2(peakReductionKw * 0.35),
      },
    ];

    await prisma.$transaction([
      prisma.optimizationRecommendation.deleteMany({ where: { optimizationRunId: run.id } }),
      prisma.optimizationRecommendation.createMany({ data: recommendations }),
      prisma.optimizationRun.update({
        where: { id: run.id },
        data: {
          status: 'COMPLETED',
          baselineCostUsd,
          optimizedCostUsd,
          estimatedSavingsUsd,
          estimatedSavingsPct,
          baselinePeakKw,
          optimizedPeakKw,
          peakReductionKw,
          renewableUtilizationPct,
          schedule,
          assumptions: {
            simulationMode: Boolean(run.inputs.includeSimulatedData),
            demandSource,
            forecastOrigin: latestForecast?.origin ?? null,
            solarCapacityKw,
            solarSource: 'RECENT_MEASUREMENTS_BY_HOUR',
            batteryPowerKw,
            batteryEnergyKwh,
            batteryEnergySource: batteryPowerKw > 0 ? 'ASSET_METADATA' : null,
            missingDemandHoursFilledWithOverallAverage: demandSource === 'RECENT_MEASUREMENTS'
              ? Array.from({ length: 24 }, (_, hour) => hour).filter((hour) => !hourlySamples.has(hour))
              : [],
            initialSocPct,
            generatorMaxKw,
            peakTargetKw: round2(peakTargetKw),
            safetyNotice: run.inputs.includeSimulatedData
              ? 'Simulation only — based on generated intervals; no equipment is controlled and this is not an operational recommendation.'
              : 'Advisory schedule only — equipment is never controlled automatically.',
          },
          completedAt: new Date(),
        },
      }),
    ]);

    const completed = await prisma.optimizationRun.findUnique({
      where: { id: run.id },
      include: {
        facility: { select: { id: true, name: true } },
        recommendations: { orderBy: { createdAt: 'asc' } },
      },
    });

    broadcastOrgEvent(app, run.organizationId, 'optimization:completed', {
      id: run.id,
      facilityId: run.facilityId,
      estimatedSavingsUsd,
      peakReductionKw,
    });

    return completed;
  } catch (err) {
    logger.error({ err, optimizationRunId: run.id }, 'Optimization run failed');
    await prisma.optimizationRun.update({
      where: { id: run.id },
      data: {
        status: 'FAILED',
        errorMessage: err.message || 'Optimization execution failed',
        completedAt: new Date(),
      },
    });
    return null;
  }
}
