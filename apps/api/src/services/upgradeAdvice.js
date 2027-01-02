// Ideas for better equipment, sized from the hours the current equipment could not cover well.
const PANEL_KW = 0.55;
const PANEL_M2 = 2.6;
// Part of a flat roof that panels can usually cover, after paths, shade and other equipment.
const USABLE_ROOF = 0.6;
// A usual size for business storage: more hours cost more than they save.
const MAX_ADDED_BATTERY_HOURS = 2;
const USABLE_BATTERY = 0.8;
const ROUND_TRIP = 0.81;
// shortcut: a typical day (about 4.2 kWh per kW) for hours without solar readings; use yearly weather data for real designs.
export const TYPICAL_SUN = Array.from({ length: 24 }, (_, hour) => (hour > 6 && hour < 18 ? 0.55 * Math.sin((hour - 6) / 12 * Math.PI) : 0));

const sum = (values) => values.reduce((total, value) => total + value, 0);
const roundUp = (value, step) => Math.ceil(value / step) * step;
const money = (value) => Math.round(value * 100) / 100;

function solarAdvice(schedule, { solarCapacityKw, solarReadingsComplete, buildingAreaSqm }) {
  const dailyYield = solarCapacityKw > 0 ? sum(schedule.map((row) => row.solarKw)) / solarCapacityKw : 0;
  // Missing hours, or a yield real panels cannot have, say nothing about what new panels would produce.
  const measured = solarReadingsComplete && dailyYield >= 1.5 && dailyYield <= 8;
  const perKw = schedule.map((row) => (measured ? row.solarKw / solarCapacityKw : TYPICAL_SUN[row.hour]));
  // Energy bought only to charge the battery is not building demand.
  const open = schedule.map((row) => Math.max(0, row.optimizedGridKw + row.generatorKw + row.unservedKw - Math.max(0, row.batteryActionKw)));
  const used = (kw) => sum(open.map((need, hour) => Math.min(need, kw * perKw[hour])));
  const dailyPerKw = sum(perKw);
  if (dailyPerKw <= 0) return [];
  // Add panels while most of what the next ones produce is used in the building and the roof has room.
  const step = 10;
  const roomFor = Math.floor((buildingAreaSqm * USABLE_ROOF) / PANEL_M2 - solarCapacityKw / PANEL_KW);
  let panels = 0;
  while (panels + step <= roomFor && used((panels + step) * PANEL_KW) - used(panels * PANEL_KW) >= 0.7 * step * PANEL_KW * dailyPerKw) panels += step;
  const addedKwh = used(panels * PANEL_KW);
  if (!panels || addedKwh < 0.03 * sum(schedule.map((row) => row.demandKw))) return [];
  const savings = sum(open.map((need, hour) => Math.min(need, panels * PANEL_KW * perKw[hour], schedule[hour].optimizedGridKw) * (schedule[hour].tariffRate ?? 0)));
  return [{
    category: 'UPGRADE_SOLAR',
    title: `Add about ${panels} solar panels (${Math.round(panels * PANEL_KW)} kW)`,
    rationale: measured
      ? `The building still needs other power while the sun is up. Based on what the current panels produce, the new ones would cover about ${Math.round(addedKwh)} kWh more a day. The size assumes a one-floor building with 60% of the roof free, so check the real roof space and the inverter size first.`
      : `There are not enough solar readings yet, so this uses typical sun. The new panels would cover about ${Math.round(addedKwh)} kWh a day. The size assumes a one-floor building with 60% of the roof free, so check the real roof space and ask an installer for a production estimate first.`,
    estimatedSavingsUsd: money(savings),
  }];
}

function batteryAdvice(schedule, { batteryEnergyKwh, batteryPowerKw, minBatterySocPct, offPeakRate, peakRate, gridImportLimitKw }) {
  const idea = (deliveredKwh, neededKw) => {
    const totalKwh = Math.round(batteryEnergyKwh + roundUp(deliveredKwh / 0.9 / USABLE_BATTERY, 10));
    const totalKw = Math.round(batteryPowerKw + roundUp(neededKw, 5));
    return {
      category: 'UPGRADE_BATTERY',
      title: batteryEnergyKwh > 0
        ? `Increase battery storage from ${Math.round(batteryEnergyKwh)} to about ${totalKwh} kWh (${totalKw} kW)`
        : `Add a battery of about ${totalKwh} kWh (${totalKw} kW)`,
    };
  };
  const demandKwh = sum(schedule.map((row) => row.demandKw));
  const mostKwh = Math.max(...schedule.map((row) => row.demandKw)) * MAX_ADDED_BATTERY_HOURS * 0.9 * USABLE_BATTERY;
  const wasted = schedule.map((row) => Math.max(0, row.solarKw - row.demandKw - Math.max(0, row.batteryActionKw)));
  const dark = schedule.filter((row) => row.solarKw < row.demandKw);
  const boughtKwh = sum(dark.map((row) => row.optimizedGridKw));
  const reusedKwh = Math.min(mostKwh, sum(wasted) * ROUND_TRIP, sum(dark.map((row) => row.optimizedGridKw + row.generatorKw + row.unservedKw)));
  if (reusedKwh > 0.03 * demandKwh) {
    const averageRate = boughtKwh > 0 ? sum(dark.map((row) => row.optimizedGridKw * (row.tariffRate ?? 0))) / boughtKwh : 0;
    return [{
      ...idea(reusedKwh, Math.max(...wasted)),
      rationale: `About ${Math.round(sum(wasted))} kWh of solar a day is not used because there is nowhere to store it. More storage would keep it for the evening.`,
      estimatedSavingsUsd: money(Math.min(reusedKwh, boughtKwh) * averageRate),
    }];
  }

  // A battery that never ran empty is big enough for the chosen plan, and a site short of power has no cheap energy to store.
  const ranEmpty = !batteryEnergyKwh || schedule.some((row) => row.batterySocPct <= minBatterySocPct + 2);
  if (!ranEmpty || schedule.some((row) => row.unservedKw > 0.5) || !(peakRate > offPeakRate / ROUND_TRIP)) return [];
  const peak = schedule.filter((row) => row.tariffRate === peakRate);
  const cheap = schedule.filter((row) => row.tariffRate === offPeakRate);
  const roomKwh = sum(cheap.map((row) => Math.max(0, gridImportLimitKw - row.optimizedGridKw)));
  const stillBoughtKwh = sum(peak.map((row) => row.optimizedGridKw));
  const shiftedKwh = Math.min(mostKwh, stillBoughtKwh, roomKwh * ROUND_TRIP);
  if (shiftedKwh <= 0.03 * demandKwh) return [];
  return [{
    ...idea(shiftedKwh, Math.max(shiftedKwh / peak.length, shiftedKwh / ROUND_TRIP / cheap.length)),
    rationale: `About ${Math.round(stillBoughtKwh)} kWh a day is still bought at the highest price. This storage could move about ${Math.round(shiftedKwh)} kWh of it to the cheap hours.`,
    estimatedSavingsUsd: money(shiftedKwh * (peakRate - offPeakRate / ROUND_TRIP)),
  }];
}

function generatorAdvice(schedule, { generators, idleGenerators }) {
  const gapKw = Math.max(...schedule.map((row) => row.unservedKw));
  const neededKw = Math.max(...schedule.map((row) => row.generatorKw + row.unservedKw));
  const sizeKw = roundUp(neededKw * 1.2, 5);
  const shortKw = Math.round(gapKw * 10) / 10;
  const category = 'UPGRADE_GENERATOR';

  if (gapKw > 0.5) {
    const idle = idleGenerators.find((asset) => Number(asset.capacityKw) >= gapKw);
    if (idle) return [{
      category: 'GENERATOR_AVAILABILITY',
      title: `Make ${idle.name} available`,
      rationale: `The current equipment is short by up to ${shortKw} kW. This generator is big enough to cover it but is not in use. Check its condition and fuel, then set its status to Online.`,
    }];
    if (!generators.length) return [{
      category,
      title: `Add a generator of about ${sizeKw} kW`,
      rationale: `The current equipment is short by up to ${shortKw} kW. This size covers it with a 20% margin. A larger grid connection is the other option. An electrician should confirm the starting loads.`,
    }];
    if (generators.length === 1) return [{
      category,
      title: `Replace ${generators[0].name} with a generator of about ${sizeKw} kW`,
      rationale: `The current equipment is short by up to ${shortKw} kW. One bigger generator is simpler to fuel and service than adding a second small one. An electrician should confirm the starting loads.`,
    }];
  }
  const largestKw = Math.max(0, ...generators.map((asset) => Number(asset.capacityKw)));
  return generators.length > 1 && neededKw > largestKw ? [{
    category,
    title: `Replace ${generators.length} generators with one of about ${sizeKw} kW`,
    rationale: `The site needs up to ${Math.round(neededKw)} kW from generators at once, more than any single one can give. One bigger unit means one engine to fuel and service. Keep an old one as backup if the site cannot lose power.`,
  }] : [];
}

/** schedule: the 24 optimized hours. Investment prices are unknown, so the advice gives a size and a daily value, never a payback time. */
export function upgradeAdvice(schedule, site) {
  return [
    // Equipment that is only switched off should be repaired before more is bought.
    ...(site.solarOff ? [] : solarAdvice(schedule, site)),
    ...(site.batteryOff ? [] : batteryAdvice(schedule, site)),
    ...(site.allowGenerator ? generatorAdvice(schedule, site) : []),
  ].map((item) => ({ estimatedSavingsUsd: 0, peakImpactKw: 0, ...item }));
}
