import { prisma } from '../lib/prisma.js';
import { captureException } from '../lib/errorTracker.js';
import { createAlertOnce } from './alertService.js';
import { broadcastOrgEvent } from '../lib/realtime.js';
import { GENERATOR_TYPES, activeAssets, activeGenerators, facilityServiceLimitKw, fuelLevelLitres, totalCapacityKw } from './facilityEstimateService.js';
import { loadProviderShares, scaleProviderAssets } from './providerAllocation.js';
import { TYPICAL_SUN, upgradeAdvice } from './upgradeAdvice.js';
import { isHourInPeak, localParts, timeOfUseRate } from './tariffs.js';

function round2(value) {
  return Math.round(value * 100) / 100;
}

/** True when the battery can keep the grid at or below levelKw in every hour of the day. */
export function batteryHoldsPeak(levelKw, netDemand, battery, chargeRoomKw) {
  let energyKwh = battery.startKwh;
  for (let hour = 0; hour < 24; hour += 1) {
    const neededKw = netDemand[hour] - levelKw;
    if (neededKw > 0) {
      if (neededKw > battery.dischargeKw || neededKw > (energyKwh - battery.minKwh) * 0.9) return false;
      energyKwh -= neededKw / 0.9;
    } else {
      const chargeKw = Math.min(battery.chargeKw, Math.max(0, chargeRoomKw(hour, levelKw)));
      energyKwh = Math.max(energyKwh, Math.min(battery.maxKwh, energyKwh + chargeKw * 0.9));
    }
  }
  return true;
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
            maxGridImportKw: Math.min(run.inputs.maxGridImportKw ?? Infinity, plan.maxGridCapacityKw),
          }
        : {}),
    };
    const tariffRatesKnown = [inputs.offPeakRate, inputs.shoulderRate, inputs.peakRate]
      .every((rate) => Number.isFinite(Number(rate)) && Number(rate) > 0);
    const isProviderRun = run.inputs.optimizerActorKind === 'PROVIDER';
    const facilityAssets = (run.inputs.includeSimulatedData && run.inputs.simulatedAssets) || run.facility.energyAssets;
    // A provider plans its share together with the customer's own assets, because the customer uses those first.
    const actorAssets = isProviderRun
      ? scaleProviderAssets(run.facility.provider?.supplyAssets, (await loadProviderShares([run.facility.providerId])).get(run.facilityId))
      : facilityAssets;
    // A customer battery without capacity or charge details must not block the provider's own battery model.
    const customerAssets = !isProviderRun ? [] : facilityAssets.filter((asset) =>
      asset.assetType !== 'BATTERY_STORAGE' || (Number(asset.metadata?.energyCapacityKwh) > 0 && asset.batteryChargePct != null));
    const assets = [...actorAssets, ...customerAssets];
    // The provider's plan does not limit the customer's own grid connection.
    const customerGridKw = totalCapacityKw(activeAssets(customerAssets, 'GRID_CONNECTION'));
    const gridAssets = activeAssets(assets, 'GRID_CONNECTION');
    const installedGridCapacityKw = totalCapacityKw(gridAssets);
    const gridImportLimitKw = Math.min(run.inputs.maxGridImportKw ?? Infinity, customerGridKw + Math.min(
      inputs.maxGridImportKw ?? Infinity,
      installedGridCapacityKw - customerGridKw,
      facilityServiceLimitKw(run.facility.gridConnection),
    ));

    // One contracted limit covers everything the provider delivers: solar, battery, generator and grid.
    const providerLimitKw = isProviderRun
      ? Math.min(Number(plan?.maxGridCapacityKw || 0) || Infinity, facilityServiceLimitKw(run.facility.gridConnection))
      : Infinity;
    const customerBatteryKw = totalCapacityKw(activeAssets(customerAssets, 'BATTERY_STORAGE'));
    const customerGeneratorKw = totalCapacityKw(activeGenerators(customerAssets));
    // Each source uses the customer's own share first; only the rest counts against the provider limit.
    const withinLimit = (kw, customerKw, leftKw) => Math.min(kw, customerKw + leftKw);
    const limitAfter = (leftKw, usedKw, customerKw) => leftKw - Math.max(0, usedKw - customerKw);

    const solarCapacityKw = totalCapacityKw(activeAssets(assets, 'SOLAR_PANELS'));
    const providerSolarShare = isProviderRun && solarCapacityKw > 0
      ? 1 - totalCapacityKw(activeAssets(customerAssets, 'SOLAR_PANELS')) / solarCapacityKw
      : 0;
    const batteries = activeAssets(assets, 'BATTERY_STORAGE');
    const installedBatteryPowerKw = totalCapacityKw(batteries);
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

    const generators = activeGenerators(assets);
    const generatorCostKnown = Number.isFinite(Number(inputs.generatorCostPerKwh)) && Number(inputs.generatorCostPerKwh) > 0;
    const generatorCostPerKwh = generatorCostKnown ? Number(inputs.generatorCostPerKwh) : null;
    const installedGeneratorCapacityKw = totalCapacityKw(generators);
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
        // Earlier simulations may have used other assets, so a test reads only its own intervals.
        ...(run.inputs.includeSimulatedData && run.inputs.simulatedMeasurementIds
          ? { id: { in: run.inputs.simulatedMeasurementIds } }
          : { recordedAt: { gte: new Date(Date.now() - 7 * 86400000) } }),
      },
      orderBy: { recordedAt: 'desc' },
      take: 1008,
    });
    const hourlySamples = new Map();
    for (const measurement of recentMeasurements) {
      const { hour } = localParts(measurement.recordedAt, run.facility.timeZone);
      const sample = hourlySamples.get(hour) ?? { demand: 0, solar: 0, count: 0 };
      sample.demand += Number(measurement.powerDemandKw || 0) + Number(measurement.unservedKw || 0);
      sample.solar += Number(measurement.renewableKw || 0);
      sample.count += 1;
      hourlySamples.set(hour, sample);
    }
    const measuredAverageDemand = recentMeasurements.length
      ? recentMeasurements.reduce((sum, item) => sum + Number(item.powerDemandKw || 0) + Number(item.unservedKw || 0), 0) / recentMeasurements.length
      : 0;
    // An hour without readings is not an hour without sun. Fill it with a typical day, scaled to the hours that were read.
    const sunHours = TYPICAL_SUN.flatMap((sun, hour) => (sun > 0 ? [hour] : []));
    const readSunHours = sunHours.filter((hour) => hourlySamples.get(hour)?.count);
    const solarReadingsComplete = readSunHours.length === sunHours.length;
    const typicalRead = readSunHours.reduce((sum, hour) => sum + TYPICAL_SUN[hour], 0);
    const measuredRead = readSunHours.reduce((sum, hour) => sum + hourlySamples.get(hour).solar / hourlySamples.get(hour).count, 0);
    const solarScaleKw = typicalRead > 0 ? Math.min(solarCapacityKw, measuredRead / typicalRead) : 0;
    const hourlySolar = Array.from({ length: 24 }, (_, hour) => {
      const sample = hourlySamples.get(hour);
      return round2(sample?.count ? sample.solar / sample.count : TYPICAL_SUN[hour] * solarScaleKw);
    });
    // Past readings still show the output of panels that are switched off now.
    const isOff = (type) => assets.some((asset) => asset.assetType === type) && !activeAssets(assets, type).length;
    const solarForHour = (hour) => solarCapacityKw > 0
      ? Math.min(solarCapacityKw, hourlySolar[hour])
      : isOff('SOLAR_PANELS') ? 0 : hourlySolar[hour];
    if ((latestForecast?.points?.length ?? 0) < 12 && recentMeasurements.length < 12) {
      const sourceLabel = run.inputs.includeSimulatedData ? 'simulated' : 'measured';
      throw new Error(`Insufficient ${sourceLabel} history: scenario analysis requires at least 12 readings in the last 7 days; found ${recentMeasurements.length}.`);
    }

    let demandSource;
    const hourlyDemand = new Array(24).fill(0);

    if ((latestForecast?.points?.length ?? 0) >= 12) {
      const forecastByLocalHour = new Map();
      for (const point of latestForecast.points) {
        const { hour } = localParts(point.targetAt, run.facility.timeZone);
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

    const netDemand = hourlyDemand.map((demand, hour) => Math.max(0, demand - solarForHour(hour)));
    const avgDemandKw = hourlyDemand.reduce((s, d) => s + d, 0) / 24;
    const arbitrageProfitable = tariffRatesKnown && inputs.peakRate > inputs.offPeakRate / 0.81;
    let peakTargetKw = !gridAssets.length
      ? 0
      : run.objective === 'PEAK_SHAVING'
        ? Math.min(gridImportLimitKw, avgDemandKw * 1.05)
        : run.objective === 'BALANCED'
          ? Math.min(gridImportLimitKw, avgDemandKw * 1.15)
          : gridImportLimitKw;
    // The battery covers what is above this level. Null means the objective has no level to hold.
    let dischargeLevelKw = null;
    if (['PEAK_SHAVING', 'BALANCED'].includes(run.objective) && gridAssets.length) {
      // A level the battery cannot hold empties it before the last peak hour, so use the lowest level it can hold.
      const balanced = run.objective === 'BALANCED';
      const heldDemand = balanced ? netDemand.map((kw, hour) => (isHourInPeak(hour, inputs.peakStartHour, inputs.peakEndHour) ? kw : 0)) : netDemand;
      const highestKw = Math.min(gridImportLimitKw, Math.max(...heldDemand));
      const battery = {
        startKwh: initialSocPct / 100 * batteryEnergyKwh,
        minKwh: inputs.minBatterySocPct / 100 * batteryEnergyKwh,
        maxKwh: inputs.maxBatterySocPct / 100 * batteryEnergyKwh,
        chargeKw: batteryPowerKw,
        dischargeKw: batteryDischargeLimitKw,
      };
      const chargeRoomKw = (hour, levelKw) => Math.max(
        solarForHour(hour) - hourlyDemand[hour],
        arbitrageProfitable && timeOfUseRate(hour, inputs) <= inputs.offPeakRate * 1.1 ? (balanced ? peakTargetKw : levelKw) - netDemand[hour] : 0
      );
      dischargeLevelKw = balanced ? 0 : peakTargetKw;
      while (dischargeLevelKw < highestKw && !batteryHoldsPeak(dischargeLevelKw, heldDemand, battery, chargeRoomKw)) {
        dischargeLevelKw = Math.min(highestKw, dischargeLevelKw + Math.max(0.5, highestKw / 200));
      }
      if (!balanced) peakTargetKw = dischargeLevelKw;
    }

    // Estimate peak-hour net load so off-peak charging only buys energy it can discharge at higher rates
    let plannedPeakDischargeKwh = 0;
    for (let h = 0; h < 24; h += 1) {
      const netH = netDemand[h];
      const highPriceHour = tariffRatesKnown && timeOfUseRate(h, inputs) > inputs.offPeakRate * 1.1;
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
      const rate = tariffRatesKnown ? timeOfUseRate(hour, inputs) : 0;

      const netDemandBeforeDispatch = Math.max(0, demandKw - solarKw);
      const excessSolarKw = Math.max(0, solarKw - demandKw);

      // The configured amp limit is not proof of a grid source. Import is
      // available only when an online grid asset is present.
      // Recorded solar was already delivered within the limit, so it only uses part of it up.
      const leftAfterSolarKw = Math.max(0, providerLimitKw - solarKw * providerSolarShare);
      const gridCapKw = (leftKw) => withinLimit(gridImportLimitKw, customerGridKw, leftKw);
      const generatorCapKw = (leftKw) => inputs.allowGenerator ? withinLimit(generatorMaxKw, customerGeneratorKw, leftKw) : 0;
      const hourGridCapKw = gridCapKw(leftAfterSolarKw);
      const baseGridKw = round2(Math.min(hourGridCapKw, netDemandBeforeDispatch));
      const baseGenKw = round2(Math.min(
        generatorCapKw(limitAfter(leftAfterSolarKw, baseGridKw, customerGridKw)),
        Math.max(0, netDemandBeforeDispatch - baseGridKw)
      ));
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
      const hourPeakTargetKw = Math.min(peakTargetKw, hourGridCapKw);
      const gridAndGenCapKw = hourGridCapKw + generatorCapKw(limitAfter(leftAfterSolarKw, hourGridCapKw, customerGridKw));
      const wouldHaveUnserved = netDemandBeforeDispatch > gridAndGenCapKw + 0.01;
      const wantsDischarge = wouldHaveUnserved || (
        run.objective === 'MAXIMIZE_RENEWABLES'
          ? netDemandBeforeDispatch > 0
          : run.objective === 'MINIMIZE_COST'
            ? (tariffRatesKnown ? rate > inputs.offPeakRate * 1.1 : isPeak)
            : (isPeak && run.objective === 'BALANCED') ||
              (run.objective === 'PEAK_SHAVING' && netDemandBeforeDispatch > hourPeakTargetKw)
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
        const gridHeadroom = Math.max(0, hourPeakTargetKw - netDemandBeforeDispatch);
        const maxChargePossible = Math.min(
          batteryPowerKw,
          gridHeadroom,
          (targetCapKwh - currentEnergyKwh) / 0.9
        );
        batteryActionKw = round2(Math.max(0, maxChargePossible));
      } else if (wantsDischarge && currentEnergyKwh > minEnergyKwh && netDemandBeforeDispatch > 0) {
        const holdsLevel = dischargeLevelKw != null && (isPeak || run.objective === 'PEAK_SHAVING');
        const neededKw = holdsLevel
          ? Math.max(0, netDemandBeforeDispatch - Math.min(dischargeLevelKw, hourGridCapKw))
          : netDemandBeforeDispatch > hourPeakTargetKw
            ? Math.max(netDemandBeforeDispatch - hourPeakTargetKw, netDemandBeforeDispatch * 0.45)
            : netDemandBeforeDispatch * 0.65;
        const maxDischargePossible = Math.max(0, Math.min(
          withinLimit(batteryDischargeLimitKw, customerBatteryKw, leftAfterSolarKw),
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
      let optGridKw;
      const leftKw = limitAfter(leftAfterSolarKw, Math.max(0, -batteryActionKw), customerBatteryKw);

      const shouldRunGenForPrice =
        tariffRatesKnown && generatorCostKnown && inputs.allowGenerator && generatorMaxKw > 0 && rate > generatorCostPerKwh;
      const shouldRunGenForCap =
        inputs.allowGenerator && generatorMaxKw > 0 && remainingLoadKw > gridCapKw(leftKw);

      if (shouldRunGenForPrice && !shouldRunGenForCap && remainingLoadKw > 0) {
        optGenKw = round2(Math.min(generatorCapKw(leftKw), remainingLoadKw));
        optGridKw = round2(Math.min(gridCapKw(limitAfter(leftKw, optGenKw, customerGeneratorKw)), Math.max(0, remainingLoadKw - optGenKw)));
      } else {
        optGridKw = round2(Math.min(gridCapKw(leftKw), remainingLoadKw));
        if (shouldRunGenForCap) {
          optGenKw = round2(Math.min(generatorCapKw(limitAfter(leftKw, optGridKw, customerGridKw)), remainingLoadKw - optGridKw));
        }
      }
      if (optGenKw > 0) generatorHours += 1;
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

    // Energy taken from the battery must be bought back later, and energy left in it does not have to be.
    const batteryUsedKwh = (initialSocPct - socPct) / 100 * batteryEnergyKwh;
    const batteryDepletionKwh = Math.max(0, batteryUsedKwh);
    if (tariffRatesKnown && gridAssets.length) optimizedCostUsd += batteryUsedKwh / 0.9 * inputs.offPeakRate;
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
      peakImpactKw: 0,
    });

    const batterySavingsUsd = round2(Math.max(0, (estimatedSavingsUsd ?? 0) - generatorSavingsUsd));
    if (batteryDischarged && batterySavingsUsd >= 0.5) recommendationCandidates.push({
      organizationId: run.organizationId,
      optimizationRunId: run.id,
      category: 'BATTERY_ARBITRAGE',
      title: 'Charge the battery in cheap or sunny hours and use it in expensive hours',
      rationale: 'The battery plan lowers the daily energy cost at the entered prices. A technician should set the charging and discharging hours from the battery chart after checking the inverter limits.',
      estimatedSavingsUsd: batterySavingsUsd,
      peakImpactKw: 0,
    });
    // A provider only sees its share for one customer, so its equipment cannot be sized from this run.
    if (!isProviderRun) {
      recommendationCandidates.push(...upgradeAdvice(schedule, {
        solarCapacityKw,
        solarReadingsComplete,
        buildingAreaSqm: run.facility.buildingAreaSqm,
        batteryEnergyKwh,
        batteryPowerKw: installedBatteryPowerKw,
        gridImportLimitKw: gridAssets.length ? gridImportLimitKw : 0,
        minBatterySocPct: inputs.minBatterySocPct,
        offPeakRate: tariffRatesKnown ? Number(inputs.offPeakRate) : 0,
        peakRate: tariffRatesKnown ? Number(inputs.peakRate) : 0,
        allowGenerator: inputs.allowGenerator,
        generators,
        idleGenerators: assets.filter((asset) => GENERATOR_TYPES.includes(asset.assetType) && !generators.includes(asset)),
        solarOff: isOff('SOLAR_PANELS'),
        batteryOff: isOff('BATTERY_STORAGE') || (batteries.length > 0 && !batteryModelComplete),
      }).map((item) => ({ organizationId: run.organizationId, optimizationRunId: run.id, ...item })));
    }

    // Maintenance advice covers only the equipment of the organization that ran the scenario.
    for (const asset of actorAssets) {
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
      if (['DIESEL_GENERATOR', 'NATURAL_GAS_GENERATOR'].includes(asset.assetType) &&
          Number(fuelCapacityLitres) > 0 && fuelLevelLitres(asset) != null &&
          Number(fuelLevelLitres(asset)) / Number(fuelCapacityLitres) <= 0.2) {
        recommendationCandidates.push({
          organizationId: run.organizationId,
          optimizationRunId: run.id,
          category: 'GENERATOR_REFUEL',
          title: `Check fuel and refill ${asset.name}`,
          rationale: `${asset.name} has about ${round2(Number(fuelLevelLitres(asset)))} L remaining (${round2(Number(fuelLevelLitres(asset)) / Number(fuelCapacityLitres) * 100)}% of its entered tank capacity). A technician should verify the tank and fuel reading before refilling.`,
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
      prisma.optimizationRecommendation.createMany({ data: recommendations.map((item, index) => ({ ...item, createdAt: new Date(Date.now() + index) })) }),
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
            customerAssetTypes: [...new Set(customerAssets.map((asset) => asset.assetType))],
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
            providerLimitKw: Number.isFinite(providerLimitKw) ? providerLimitKw : null,
            batteryDepletionKwh: round2(batteryDepletionKwh),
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

    if (recommendations.length && !run.inputs.includeSimulatedData) {
      await createAlertOnce({
        organizationId: run.organizationId,
        facilityId: run.facilityId,
        category: 'OPTIMIZATION_RECOMMENDATION',
        severity: 'INFO',
        title: 'New optimization recommendations',
        message: `Recommendations for ${run.facility.name} are waiting on the Optimization page.`,
        app,
      });
    }
    broadcastOrgEvent(app, run.organizationId, 'optimization:completed', {
      id: run.id,
      facilityId: run.facilityId,
      estimatedSavingsUsd,
      peakReductionKw,
    });

    return completed;
  } catch (err) {
    captureException(err, { optimizationRunId: run.id }, 'Optimization run failed');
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
