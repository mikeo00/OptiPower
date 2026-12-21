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

function facilityConnectionLimitKw(connection = '') {
  const match = String(connection).match(/approx\.\s*([\d.]+)\s*kW/i);
  return match ? Math.max(0, Number(match[1]) || 0) : 0;
}

export async function executeOptimizationRun(optimizationRunId, { app } = {}) {
  const run = await prisma.optimizationRun.findUnique({
    where: { id: optimizationRunId },
    include: {
      facility: {
        include: {
          energyAssets: true,
          providerTariffPlan: true,
          provider: { select: { supplyAssets: true } },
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
    const tariffRatesKnown = [inputs.offPeakRate, inputs.shoulderRate, inputs.peakRate]
      .every((rate) => Number.isFinite(Number(rate)) && Number(rate) > 0);
    const providerAssets = (Array.isArray(run.facility.provider?.supplyAssets) ? run.facility.provider.supplyAssets : [])
      .map((asset) => ({ ...asset, status: asset.status || 'ONLINE', metadata: asset.metadata ?? null }));
    const assets = run.inputs.optimizerActorKind === 'PROVIDER'
      ? providerAssets
      : (run.facility.energyAssets ?? []);
    const gridAssets = assets.filter((asset) => asset.assetType === 'GRID_CONNECTION' && !['OFFLINE', 'FAULT', 'STANDBY'].includes(asset.status));
    const installedGridCapacityKw = gridAssets.reduce((sum, asset) => sum + Number(asset.capacityKw || 0), 0);
    const facilityServiceLimitKw = facilityConnectionLimitKw(run.facility.gridConnection);
    const declaredGridLimitKw = Number(inputs.maxGridImportKw || installedGridCapacityKw);
    const gridImportLimitKw = gridAssets.length
      ? Math.min(
          declaredGridLimitKw,
          installedGridCapacityKw,
          ...(facilityServiceLimitKw > 0 ? [facilityServiceLimitKw] : []),
          ...(plan?.maxGridCapacityKw > 0 ? [Number(plan.maxGridCapacityKw)] : []),
        )
      : 0;

    const solarCapacityKw = assets
      .filter((a) => a.assetType === 'SOLAR_PANELS' && !['OFFLINE', 'FAULT', 'STANDBY'].includes(a.status))
      .reduce((sum, a) => sum + Number(a.capacityKw || 0), 0);

    const batteries = assets.filter(
      (a) => a.assetType === 'BATTERY_STORAGE' && !['OFFLINE', 'FAULT', 'STANDBY'].includes(a.status)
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
      (a) => ['DIESEL_GENERATOR', 'NATURAL_GAS_GENERATOR'].includes(a.assetType) &&
        !['OFFLINE', 'FAULT', 'STANDBY'].includes(a.status) &&
        ((a.fuelLevelLitres ?? a.metadata?.fuelLevelLitres) == null || Number(a.fuelLevelLitres ?? a.metadata?.fuelLevelLitres) > 0)
    );
    const generatorCostKnown = Number.isFinite(Number(inputs.generatorCostPerKwh)) && Number(inputs.generatorCostPerKwh) > 0;
    const generatorCostPerKwh = generatorCostKnown ? Number(inputs.generatorCostPerKwh) : null;
    const installedGeneratorCapacityKw = generators.reduce((sum, a) => sum + Math.max(0, Number(a.capacityKw || 0)), 0);
    const generatorMaxKw = Math.min(
      installedGeneratorCapacityKw,
      inputs.generatorMaxKw == null ? installedGeneratorCapacityKw : Math.max(0, Number(inputs.generatorMaxKw))
    );

    // Determine 24h demand profile from latest hourly forecast, recent measurements, or facility area
    const latestForecast = run.inputs.includeSimulatedData ? null : await prisma.forecastRun.findFirst({
      where: {
        organizationId: run.facility.organizationId,
        facilityId: run.facilityId,
        granularity: 'HOURLY',
        status: 'COMPLETED',
        origin: { not: 'SIMULATED' },
        createdAt: { gte: new Date(Date.now() - 7 * 86400000) },
      },
      orderBy: { createdAt: 'desc' },
      include: { points: { orderBy: { targetAt: 'asc' }, take: 24 } },
    });

    const recentMeasurements = await prisma.energyMeasurement.findMany({
      where: {
        organizationId: run.facility.organizationId,
        facilityId: run.facilityId,
        dataSource: run.inputs.includeSimulatedData ? 'SIMULATED' : { not: 'SIMULATED' },
        recordedAt: { gte: new Date(Date.now() - 7 * 86400000) },
      },
      orderBy: { recordedAt: 'desc' },
      take: 1008,
    });
    const hourlySamples = new Map();
    for (const measurement of recentMeasurements) {
      let hour;
      try {
        hour = Number(new Intl.DateTimeFormat('en-US', {
          timeZone: run.facility.timeZone || 'UTC',
          hour: '2-digit',
          hourCycle: 'h23',
        }).format(new Date(measurement.recordedAt)));
      } catch {
        hour = new Date(measurement.recordedAt).getUTCHours();
      }
      const sample = hourlySamples.get(hour) ?? { demand: 0, solar: 0, count: 0 };
      sample.demand += Number(measurement.powerDemandKw || 0) + Number(measurement.unservedKw || 0);
      sample.solar += Number(measurement.renewableKw || 0);
      sample.count += 1;
      hourlySamples.set(hour, sample);
    }
    const measuredAverageDemand = recentMeasurements.length
      ? recentMeasurements.reduce((sum, item) => sum + Number(item.powerDemandKw || 0) + Number(item.unservedKw || 0), 0) / recentMeasurements.length
      : 0;
    const hourlySolar = Array.from({ length: 24 }, (_, hour) => {
      const sample = hourlySamples.get(hour);
      return sample?.count ? round2(sample.solar / sample.count) : 0;
    });
    const solarForHour = (hour) => solarCapacityKw > 0
      ? Math.min(solarCapacityKw, hourlySolar[hour])
      : hourlySolar[hour];
    if ((latestForecast?.points?.length ?? 0) < 12 && recentMeasurements.length < 12) {
      const sourceLabel = run.inputs.includeSimulatedData ? 'simulated' : 'measured';
      throw new Error(`Insufficient ${sourceLabel} history: scenario analysis requires at least 12 readings in the last 7 days; found ${recentMeasurements.length}.`);
    }

    let demandSource;
    const hourlyDemand = new Array(24).fill(0);

    if ((latestForecast?.points?.length ?? 0) >= 12) {
      const forecastByLocalHour = new Map();
      for (const point of latestForecast.points) {
        let hour;
        try {
          hour = Number(new Intl.DateTimeFormat('en-US', {
            timeZone: run.facility.timeZone || 'UTC', hour: '2-digit', hourCycle: 'h23',
          }).format(new Date(point.targetAt)));
        } catch {
          hour = new Date(point.targetAt).getUTCHours();
        }
        const demand = Number(point.predictedDemandKw);
        if (Number.isInteger(hour) && hour >= 0 && hour < 24 && Number.isFinite(demand) && demand >= 0) {
          forecastByLocalHour.set(hour, round2(demand));
        }
      }
      const forecastMean = forecastByLocalHour.size
        ? [...forecastByLocalHour.values()].reduce((sum, value) => sum + value, 0) / forecastByLocalHour.size
        : measuredAverageDemand;
      demandSource = forecastByLocalHour.size >= 12 ? 'LATEST_FORECAST_BY_LOCAL_HOUR' : 'RECENT_MEASUREMENTS';
      for (let h = 0; h < 24; h += 1) {
        const measured = hourlySamples.get(h);
        hourlyDemand[h] = forecastByLocalHour.get(h) ??
          (demandSource === 'RECENT_MEASUREMENTS' && measured?.count ? round2(measured.demand / measured.count) : round2(forecastMean));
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
    const peakTargetKw = !gridAssets.length
      ? 0
      :
      run.objective === 'PEAK_SHAVING'
        ? Math.min(gridImportLimitKw, avgDemandKw * 1.05)
        : run.objective === 'BALANCED'
          ? Math.min(gridImportLimitKw, avgDemandKw * 1.15)
          : gridImportLimitKw;

    // Estimate peak-hour net load so off-peak charging only buys energy it can discharge at higher rates
    let plannedPeakDischargeKwh = 0;
    for (let h = 0; h < 24; h += 1) {
      const solarH = solarForHour(h);
      const netH = Math.max(0, hourlyDemand[h] - solarH);
      const highPriceHour = tariffRatesKnown && hourlyTariff(h, inputs) > inputs.offPeakRate * 1.1;
      if (
        (run.objective === 'MINIMIZE_COST' && highPriceHour) ||
        (run.objective === 'BALANCED' && isHourInPeak(h, inputs.peakStartHour, inputs.peakEndHour)) ||
        (run.objective === 'PEAK_SHAVING' && netH > peakTargetKw)
      ) {
        plannedPeakDischargeKwh += Math.min(batteryDischargeLimitKw, netH);
      }
    }

    // Keep the measured/entered starting SoC. The configured maximum limits
    // future charging and must not silently discard energy at run start.
    let socPct = Math.min(100, Math.max(0, initialSocPct));
    const schedule = [];

    let baselineCostUsd = 0;
    let optimizedCostUsd = 0;
    let costEstimateAvailable = true;
    let baselinePeakKw = 0;
    let optimizedPeakKw = 0;
    let totalDemandKwh = 0;
    let baselineUnservedKwh = 0;
    let optimizedUnservedKwh = 0;
    let totalSolarUsedKwh = 0;
    let generatorSavingsUsd = 0;
    let generatorHours = 0;
    let batteryDischarged = false;
    let generatorSubstitution = false;

    for (let hour = 0; hour < 24; hour += 1) {
      const demandKw = hourlyDemand[hour];
      const solarKw = solarForHour(hour);
      const rate = tariffRatesKnown ? hourlyTariff(hour, inputs) : 0;

      const netDemandBeforeDispatch = Math.max(0, demandKw - solarKw);
      const excessSolarKw = Math.max(0, solarKw - demandKw);

      // The configured amp limit is not proof of a grid source. Import is
      // available only when an online grid asset is present.
      const baseGenKw = round2(
        inputs.allowGenerator && generatorMaxKw > 0
          ? Math.min(generatorMaxKw, Math.max(0, netDemandBeforeDispatch - gridImportLimitKw))
          : 0
      );
      const baseGridKw = round2(Math.min(gridImportLimitKw, Math.max(0, netDemandBeforeDispatch - baseGenKw)));
      const baseUnservedKw = round2(Math.max(0, netDemandBeforeDispatch - baseGenKw - baseGridKw));
      const baseCostKnown = (baseGridKw === 0 || tariffRatesKnown) && (baseGenKw === 0 || generatorCostKnown);
      const baseCost = baseCostKnown
        ? round2(baseGridKw * rate + baseGenKw * (generatorCostPerKwh ?? 0))
        : null;
      if (baseCost == null) costEstimateAvailable = false;
      else baselineCostUsd += baseCost;
      baselinePeakKw = Math.max(baselinePeakKw, baseGridKw);

      // Optimized dispatch
      let batteryActionKw = 0; // + = charging, - = discharging
      const currentEnergyKwh = (socPct / 100) * batteryEnergyKwh;
      const minEnergyKwh = (inputs.minBatterySocPct / 100) * batteryEnergyKwh;
      const maxEnergyKwh = (inputs.maxBatterySocPct / 100) * batteryEnergyKwh;

      const isPeak = isHourInPeak(hour, inputs.peakStartHour, inputs.peakEndHour);
      const gridAndGenCapKw = gridImportLimitKw + (inputs.allowGenerator ? generatorMaxKw : 0);
      const wouldHaveUnserved = netDemandBeforeDispatch > gridAndGenCapKw + 0.01;
      const arbitrageProfitable = tariffRatesKnown && inputs.peakRate > inputs.offPeakRate / 0.81;
      const wantsDischarge = wouldHaveUnserved || (
        run.objective === 'MAXIMIZE_RENEWABLES'
          ? netDemandBeforeDispatch > 0
          : run.objective === 'MINIMIZE_COST'
            ? (tariffRatesKnown ? rate > inputs.offPeakRate * 1.1 : isPeak)
            : (isPeak && run.objective === 'BALANCED') ||
              (run.objective === 'PEAK_SHAVING' && netDemandBeforeDispatch > peakTargetKw)
      );

      if (excessSolarKw > 0 && currentEnergyKwh < maxEnergyKwh) {
        // Charge from excess solar first
        const maxChargePossible = Math.min(
          batteryPowerKw,
          excessSolarKw,
          (maxEnergyKwh - currentEnergyKwh) / 0.9
        );
        batteryActionKw = round2(maxChargePossible);
      } else if (
        arbitrageProfitable && rate <= inputs.offPeakRate * 1.1 &&
        currentEnergyKwh < Math.min(maxEnergyKwh, minEnergyKwh + plannedPeakDischargeKwh / 0.9) &&
        run.objective !== 'MAXIMIZE_RENEWABLES' &&
        !wouldHaveUnserved
      ) {
        // Off-peak grid arbitrage charging, capped to planned peak discharge need
        const targetCapKwh = Math.min(maxEnergyKwh, minEnergyKwh + plannedPeakDischargeKwh / 0.9);
        const gridHeadroom = Math.max(0, peakTargetKw - netDemandBeforeDispatch);
        const maxChargePossible = Math.min(
          batteryPowerKw,
          gridHeadroom,
          (targetCapKwh - currentEnergyKwh) / 0.9
        );
        batteryActionKw = round2(Math.max(0, maxChargePossible));
      } else if (wantsDischarge && currentEnergyKwh > minEnergyKwh && netDemandBeforeDispatch > 0) {
        const neededKw =
          netDemandBeforeDispatch > peakTargetKw
            ? Math.max(netDemandBeforeDispatch - peakTargetKw, netDemandBeforeDispatch * 0.45)
            : netDemandBeforeDispatch * 0.65;
        const maxDischargePossible = Math.max(0, Math.min(
          batteryDischargeLimitKw,
          neededKw,
          (currentEnergyKwh - minEnergyKwh) * 0.9
        ));
        batteryActionKw = -round2(maxDischargePossible);
        if (batteryActionKw < 0) batteryDischarged = true;
      }

      const nextEnergyKwh = Math.min(
        batteryEnergyKwh,
        Math.max(0, currentEnergyKwh + (batteryActionKw >= 0 ? batteryActionKw * 0.9 : batteryActionKw / 0.9))
      );
      socPct = batteryEnergyKwh > 0 ? round2((nextEnergyKwh / batteryEnergyKwh) * 100) : 0;

      const remainingLoadKw = Math.max(0, netDemandBeforeDispatch + batteryActionKw);
      let optGenKw = 0;
      let optGridKw = remainingLoadKw;

      const shouldRunGenForPrice =
        tariffRatesKnown && generatorCostKnown && inputs.allowGenerator && generatorMaxKw > 0 && rate > generatorCostPerKwh;
      const shouldRunGenForCap =
        inputs.allowGenerator && generatorMaxKw > 0 && remainingLoadKw > gridImportLimitKw;

      if (shouldRunGenForCap) {
        optGenKw = round2(Math.min(generatorMaxKw, remainingLoadKw - gridImportLimitKw));
        optGridKw = round2(Math.min(gridImportLimitKw, Math.max(0, remainingLoadKw - optGenKw)));
        generatorHours += 1;
      } else if (shouldRunGenForPrice && remainingLoadKw > 0) {
        optGenKw = round2(Math.min(generatorMaxKw, remainingLoadKw));
        optGridKw = round2(Math.min(gridImportLimitKw, Math.max(0, remainingLoadKw - optGenKw)));
        generatorHours += 1;
      } else {
        optGridKw = round2(Math.min(gridImportLimitKw, remainingLoadKw));
      }
      if (optGenKw > baseGenKw + 0.01) generatorSubstitution = true;

      const optCostKnown = (optGridKw === 0 || tariffRatesKnown) && (optGenKw === 0 || generatorCostKnown);
      const optCost = optCostKnown
        ? round2(optGridKw * rate + optGenKw * (generatorCostPerKwh ?? 0))
        : null;
      if (optCost == null) costEstimateAvailable = false;
      else optimizedCostUsd += optCost;
      const optUnservedKw = round2(Math.max(0, remainingLoadKw - optGenKw - optGridKw));
      if (generatorCostKnown) generatorSavingsUsd += Math.max(0, optGenKw - baseGenKw) * Math.max(0, rate - generatorCostPerKwh);
      optimizedPeakKw = Math.max(optimizedPeakKw, optGridKw);

      totalDemandKwh += demandKw;
      baselineUnservedKwh += baseUnservedKw;
      optimizedUnservedKwh += optUnservedKw;
      totalSolarUsedKwh += Math.min(demandKw + Math.max(0, batteryActionKw), solarKw);

      schedule.push({
        hour,
        label: `${String(hour).padStart(2, '0')}:00`,
        demandKw,
        solarKw,
        tariffRate: tariffRatesKnown ? rate : null,
        baselineGridKw: baseGridKw,
        optimizedGridKw: optGridKw,
        baselineUnservedKw: baseUnservedKw,
        unservedKw: optUnservedKw,
        batteryActionKw,
        batterySocPct: socPct,
        generatorKw: optGenKw,
        baselineCostUsd: baseCost,
        optimizedCostUsd: optCost,
      });
    }

    baselineCostUsd = costEstimateAvailable ? round2(baselineCostUsd) : null;
    optimizedCostUsd = costEstimateAvailable ? round2(optimizedCostUsd) : null;
    const estimatedSavingsUsd = costEstimateAvailable ? round2(Math.max(0, baselineCostUsd - optimizedCostUsd)) : null;
    const estimatedSavingsPct =
      costEstimateAvailable && baselineCostUsd > 0 ? round2((estimatedSavingsUsd / baselineCostUsd) * 100) : null;
    baselinePeakKw = round2(baselinePeakKw);
    optimizedPeakKw = round2(optimizedPeakKw);
    const peakReductionKw = round2(Math.max(0, baselinePeakKw - optimizedPeakKw));
    const renewableUtilizationPct =
      totalDemandKwh > 0 ? round2(Math.min(100, (totalSolarUsedKwh / totalDemandKwh) * 100)) : 0;

    const recommendationCandidates = [];
    if (batteryModelComplete && batteryPowerKw > 0 && baselineUnservedKwh - optimizedUnservedKwh > 0.01) recommendationCandidates.push({
      organizationId: run.organizationId,
      optimizationRunId: run.id,
      category: 'BATTERY_SUPPORT',
      title: 'Use available battery energy to cover unmet load',
      rationale: `The battery schedule lowers estimated unmet demand from ${round2(baselineUnservedKwh)} kWh to ${round2(optimizedUnservedKwh)} kWh. A technician should confirm the battery and inverter settings before applying a real schedule.`,
      estimatedSavingsUsd: 0,
      peakImpactKw: 0,
    });
    const peakShavingResources = [
      ...(batteryDischarged ? ['battery storage'] : []),
      ...(generatorSubstitution ? ['generator dispatch'] : []),
    ];
    if (gridAssets.length > 0 && peakReductionKw > 0.01 && peakShavingResources.length > 0) recommendationCandidates.push({
        organizationId: run.organizationId,
        optimizationRunId: run.id,
        category: 'PEAK_SHAVING',
        title: `Reduce modeled grid peak by ${peakReductionKw} kW`,
        rationale: `The modeled dispatch lowers the grid peak from ${baselinePeakKw} kW to ${optimizedPeakKw} kW using ${peakShavingResources.join(' and ')}. A qualified technician must check the equipment limits and changeover before anyone applies a real operating schedule.`,
        estimatedSavingsUsd: 0,
        peakImpactKw: peakReductionKw,
      });
    if (generators.length > 0 && generatorHours > 0 && generatorSavingsUsd > 0) recommendationCandidates.push({
      organizationId: run.organizationId,
      optimizationRunId: run.id,
      category: 'GENERATOR_DISPATCH',
      title: `Review generator operation for ${generatorHours} modeled hours`,
      rationale: `The scenario found a possible cost benefit using the entered generator cost of $${generatorCostPerKwh}/kWh. A technician should check that fuel and maintenance costs are entered correctly and follow the generator's operating limits. The website does not change its schedule.`,
      estimatedSavingsUsd: round2(generatorSavingsUsd),
      peakImpactKw: round2(peakReductionKw * 0.35),
    });

    for (const asset of assets) {
      const metadata = asset.metadata && typeof asset.metadata === 'object' ? asset.metadata : {};
      const commissionedOn = asset.commissionedOn ?? metadata.commissionedOn;
      const serviceLifeYears = asset.serviceLifeYears ?? metadata.serviceLifeYears;
      if (commissionedOn && Number(serviceLifeYears) > 0 && !['OFFLINE', 'FAULT'].includes(asset.status)) {
        const expiry = new Date(commissionedOn);
        expiry.setFullYear(expiry.getFullYear() + Number(serviceLifeYears));
        const daysLeft = Math.ceil((expiry.getTime() - Date.now()) / 86400000);
        if (daysLeft <= 30) recommendationCandidates.push({
          organizationId: run.organizationId,
          optimizationRunId: run.id,
          category: 'ASSET_SERVICE',
          title: `Inspect ${asset.name} service-life date`,
          rationale: daysLeft < 0
            ? `${asset.name} passed its configured service-life date by ${Math.abs(daysLeft)} days. Ask a qualified technician to inspect it and update its condition and service record.`
            : `${asset.name} reaches its configured service-life date in ${daysLeft} days. Arrange an inspection and confirm whether replacement is due; age alone does not prove the asset has failed.`,
          estimatedSavingsUsd: 0,
          peakImpactKw: 0,
        });
      }
      const fuelCapacityLitres = asset.fuelCapacityLitres ?? metadata.fuelCapacityLitres;
      const fuelLevelLitres = asset.fuelLevelLitres ?? metadata.fuelLevelLitres;
      if (['DIESEL_GENERATOR', 'NATURAL_GAS_GENERATOR'].includes(asset.assetType) &&
          Number(fuelCapacityLitres) > 0 && fuelLevelLitres != null &&
          Number(fuelLevelLitres) / Number(fuelCapacityLitres) <= 0.2) {
        recommendationCandidates.push({
          organizationId: run.organizationId,
          optimizationRunId: run.id,
          category: 'GENERATOR_REFUEL',
          title: `Check fuel and refill ${asset.name}`,
          rationale: `${asset.name} has about ${round2(Number(fuelLevelLitres))} L remaining (${round2(Number(fuelLevelLitres) / Number(fuelCapacityLitres) * 100)}% of its entered tank capacity). A technician should verify the tank and fuel reading before refilling.`,
          estimatedSavingsUsd: 0,
          peakImpactKw: 0,
        });
      }
    }
    if (batteryModelComplete && initialSocPct <= 20) recommendationCandidates.push({
      organizationId: run.organizationId,
      optimizationRunId: run.id,
      category: 'BATTERY_CHARGE_CHECK',
      title: 'Check low battery charge and solar charging',
      rationale: `The latest configured battery charge is ${round2(initialSocPct)}%. Check the battery, solar production, and charging connections. Night-time solar output is zero; low charge alone does not prove a fault.`,
      estimatedSavingsUsd: 0,
      peakImpactKw: 0,
    });

    const completedBefore = await prisma.optimizationRecommendation.findMany({
      where: { status: 'COMPLETED', optimizationRun: { facilityId: run.facilityId } },
      select: { category: true, title: true, rationale: true },
    });
    const completedActions = new Set(completedBefore.map((item) => `${item.category}\u0000${item.title}\u0000${item.rationale}`));
    const recommendations = recommendationCandidates.filter((item) =>
      !completedActions.has(`${item.category}\u0000${item.title}\u0000${item.rationale}`)
    );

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
            availableAssetTypes: [...new Set(assets.filter((asset) => asset.status !== 'OFFLINE' && asset.status !== 'FAULT').map((asset) => asset.assetType))],
            batteryPowerKw,
            batteryEnergyKwh,
            batteryEnergySource: batteryPowerKw > 0 ? 'ASSET_METADATA' : null,
            batteryRoundTripEfficiency: 0.81,
            missingDemandHoursFilledWithOverallAverage: demandSource === 'RECENT_MEASUREMENTS'
              ? Array.from({ length: 24 }, (_, hour) => hour).filter((hour) => !hourlySamples.has(hour))
              : [],
            initialSocPct,
            generatorMaxKw,
            gridAvailable: gridAssets.length > 0,
            gridImportLimitKw,
            baselineUnservedKwh: round2(baselineUnservedKwh),
            optimizedUnservedKwh: round2(optimizedUnservedKwh),
            measurementSources: [...new Set(recentMeasurements.map((measurement) => measurement.dataSource))],
            timeZone: run.facility.timeZone || 'UTC',
            tariffRatesAvailable: tariffRatesKnown,
            generatorCostAvailable: generatorCostKnown,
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
