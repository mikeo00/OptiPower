import { getWeatherForecast } from './weatherService.js';

const round = (value, places = 1) => Math.round(Number(value || 0) * (10 ** places)) / (10 ** places);

function facilityClock(date, timeZone) {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone: timeZone || 'UTC', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(date);
  const fields = Object.fromEntries(parts.filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]));
  return { weekday: fields.weekday, hour: Number(fields.hour) + Number(fields.minute) / 60 };
}

function parseTime(value) {
  const match = String(value).match(/(\d{1,2}):(\d{2})/);
  return match ? Number(match[1]) + Number(match[2]) / 60 : null;
}

function residentialActivity(hour) {
  if (hour >= 3 && hour < 5) return 0.08;
  if (hour < 3 || hour >= 23) return 0.2;
  if (hour >= 5 && hour < 9) return 0.62;
  if (hour >= 9 && hour < 11) return 0.7;
  if (hour >= 11 && hour < 15) return 0.94;
  if (hour >= 15 && hour < 18) return 0.9;
  if (hour >= 18 && hour < 22) return 1;
  return 0.72;
}

function residentialLighting(hour) {
  if (hour >= 3 && hour < 5) return 0.12;
  if (hour < 3 || hour >= 23) return 0.25;
  if (hour >= 5 && hour < 9) return 0.75;
  if (hour >= 9 && hour < 18) return 0.4;
  return 1;
}

function facilityActivity(facilityType, hour) {
  if (facilityType === 'CIVILIAN') return residentialActivity(hour);
  if (facilityType === 'HOSPITAL') return hour >= 0 && hour < 6 ? 0.76 : hour < 9 ? 0.88 : hour < 17 ? 1 : hour < 22 ? 0.94 : 0.82;
  if (facilityType === 'HOTEL') return hour < 6 ? 0.5 : hour < 9 ? 0.86 : hour < 16 ? 0.7 : hour < 22 ? 1 : 0.74;
  if (facilityType === 'FACTORY' || facilityType === 'INDUSTRIAL') return hour < 6 ? 0.65 : hour < 9 ? 0.82 : hour < 17 ? 1 : hour < 22 ? 0.9 : 0.72;
  return hour < 7 ? 0.22 : hour < 9 ? 0.7 : hour < 16 ? 1 : hour < 19 ? 0.88 : hour < 22 ? 0.55 : 0.28;
}

function fallbackWeather(timeZone = 'UTC', date = new Date()) {
  const formatter = new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const localNow = formatter.format(date).replace(' ', 'T');
  const localHour = Number(localNow.slice(11, 13));
  const offsetSeconds = Math.round((Date.parse(`${localNow}:00Z`) - date.getTime()) / 1000);
  const pointForHour = (hour) => {
    const daylightFactor = hour >= 6 && hour < 18 ? Math.max(0, Math.sin(((hour - 6) / 12) * Math.PI)) : 0;
    return { temperature_2m: 20, relative_humidity_2m: 50, cloud_cover: 50, shortwave_radiation: Math.round(daylightFactor * 550), is_day: daylightFactor > 0.01 ? 1 : 0, weather_code: 0 };
  };
  const firstHour = new Date(date);
  firstHour.setUTCMinutes(0, 0, 0);
  const hourly = Array.from({ length: 48 }, (_, offset) => {
    const localDate = new Date(firstHour);
    localDate.setUTCHours(localDate.getUTCHours() + offset);
    const stamp = formatter.format(localDate).replace(' ', 'T').slice(0, 13) + ':00';
    return { stamp, point: pointForHour(Number(stamp.slice(11, 13))) };
  });
  return {
    timezone: timeZone || 'UTC', utc_offset_seconds: offsetSeconds,
    current: { time: localNow, ...pointForHour(localHour), temperature_2m: 20 },
    hourly: {
      time: hourly.map((item) => item.stamp),
      temperature_2m: hourly.map(() => 20), cloud_cover: hourly.map(() => 50),
      shortwave_radiation: hourly.map((item) => item.point.shortwave_radiation),
      is_day: hourly.map((item) => item.point.is_day),
    },
  };
}

export function getFacilityScheduleState(schedule, date, timeZone) {
  const text = String(schedule || '24/7').toLowerCase();
  if (/24\s*\/\s*7|always|all\s*day/.test(text)) return { open: true, hoursPerDay: 24 };
  const times = [...text.matchAll(/\d{1,2}:\d{2}/g)].map((match) => parseTime(match[0]));
  if (times.length < 2) return { open: true, hoursPerDay: 24, unparsed: true };
  const [start, end] = times;
  const duration = (end - start + 24) % 24 || 24;
  const clock = facilityClock(date, timeZone);
  const weekday = !['Sat', 'Sun'].includes(clock.weekday);
  const allowedDay = /weekdays|business\s*days|mon(?:day)?\s*[-–]\s*fri/.test(text) ? weekday : true;
  const localHour = clock.hour;
  const openNow = start < end ? localHour >= start && localHour < end : localHour >= start || localHour < end;
  return { open: allowedDay && openNow, hoursPerDay: duration };
}

function loadPower(facility, assets, weatherPoint, date) {
  // Homes and hospitals keep essential loads running outside business hours.
  const schedule = ['CIVILIAN', 'HOSPITAL'].includes(facility.facilityType)
    ? { open: true, hoursPerDay: 24 }
    : getFacilityScheduleState(facility.operatingSchedule, date, facility.timeZone);
  if (!schedule.open) return { demandKw: 0, scheduleOpen: false, loadBasis: 'Facility is outside configured operating hours' };

  const daylight = Number(weatherPoint.shortwave_radiation || 0);
  const temp = Number(weatherPoint.temperature_2m ?? 20);
  const hvacFactor = temp < 20 ? Math.min(1, 0.2 + (20 - temp) * 0.045) : temp > 25 ? Math.min(1, 0.2 + (temp - 25) * 0.045) : 0.18;
  const clockHour = facilityClock(date, facility.timeZone).hour;
  const activityFactor = facilityActivity(facility.facilityType, clockHour);
  const lightingFactor = facility.facilityType === 'CIVILIAN'
    ? residentialLighting(clockHour)
    : facility.facilityType === 'HOSPITAL'
      ? (clockHour < 6 ? 0.65 : clockHour < 18 ? (daylight > 180 ? 0.4 : 0.85) : 0.9)
      : facility.facilityType === 'HOTEL'
        ? (clockHour < 6 ? 0.35 : clockHour < 9 ? 0.8 : clockHour < 16 ? 0.4 : 1)
    : daylight > 180 ? 0.35 : 1;
  const loads = assets.filter((asset) => asset.assetType === 'EQUIPMENT_LOAD' && !['OFFLINE', 'FAULT', 'STANDBY'].includes(asset.status));
  if (!loads.length) {
    const zoneEstimate = Number(facility.estimatedBaseLoadKw || 0);
    const zones = facility.zones && typeof facility.zones === 'object' ? facility.zones : {};
    const zoneHvacKw = Math.min(zoneEstimate, Math.max(0, Number(zones.hvacKw || 0)));
    const zoneLightingKw = Math.min(Math.max(0, zoneEstimate - zoneHvacKw), Math.max(0, Number(zones.lightingKw || 0)));
    const generalLoadKw = Math.max(0, zoneEstimate - zoneHvacKw - zoneLightingKw) * activityFactor;
    const weatherAdjustedZoneLoad = generalLoadKw + zoneHvacKw * hvacFactor + zoneLightingKw * lightingFactor;
    return {
      demandKw: zoneEstimate > 0 ? weatherAdjustedZoneLoad : null,
      scheduleOpen: true,
      loadBasis: zoneEstimate > 0 ? 'Facility zone estimate; no equipment load records' : 'Add equipment/load inventory or a verified meter reading',
    };
  }

  const demandKw = loads.reduce((total, asset) => {
    const metadata = asset.metadata && typeof asset.metadata === 'object' ? asset.metadata : {};
    const category = String(metadata.loadCategory || 'GENERAL').toUpperCase();
    const hours = Math.max(0, Math.min(24, Number(metadata.dailyOperatingHours ?? schedule.hoursPerDay)));
    const duty = Math.min(1, hours / Math.max(1, schedule.hoursPerDay));
    let utilization = category === 'HVAC' ? hvacFactor : category === 'LIGHTING' ? 0.68 * lightingFactor : 0.68 * activityFactor;
    return total + Number(asset.capacityKw || 0) * duty * utilization;
  }, 0);
  return { demandKw, scheduleOpen: true, loadBasis: 'Installed equipment/load ratings with schedule, lighting, and temperature assumptions' };
}

function solarOutputKw(assets, radiationWm2, isDay) {
  // Radiation forecasts can contain small night-time noise. Do not let it
  // create solar generation when the weather provider marks the sun as down.
  if (isDay === false || isDay === 0) return 0;
  const capacity = assets
    .filter((asset) => asset.assetType === 'SOLAR_PANELS' && !['OFFLINE', 'FAULT', 'STANDBY'].includes(asset.status))
    .reduce((sum, asset) => sum + Number(asset.capacityKw || 0), 0);
  return Math.max(0, Math.min(capacity, capacity * Math.max(0, Number(radiationWm2 || 0)) / 1000 * 0.82));
}

function facilityConnectionCapacityKw(connection = '') {
  const match = String(connection).match(/approx\.\s*([\d.]+)\s*kW/i);
  return match ? Math.max(0, Number(match[1]) || 0) : 0;
}

function dispatchHour(demandKw, solarKw, assets, state, hours = 1, facility = null, radiationWm2 = 0, isDay = true) {
  const rawProviderAssets = Array.isArray(facility?.provider?.supplyAssets) ? facility.provider.supplyAssets : [];
  const providerAvailable = facility?.providerConnectionStatus === 'APPROVED' && Boolean(facility?.providerId) && rawProviderAssets.length > 0;
  const providerAssets = providerAvailable ? rawProviderAssets : [];
  const providerSolarPotentialKw = providerAvailable
    ? providerAssets
      .filter((asset) => asset.assetType === 'SOLAR_PANELS' && !['OFFLINE', 'FAULT', 'STANDBY'].includes(asset.status))
      .reduce((sum, asset) => sum + Math.max(0, Number(asset.capacityKw || 0)), 0) *
        (isDay === false || isDay === 0 ? 0 : Math.max(0, Number(radiationWm2 || 0)) / 1000 * 0.82)
    : 0;
  const totalSolarPotentialKw = solarKw + providerSolarPotentialKw;
  let remaining = Math.max(0, demandKw - totalSolarPotentialKw);
  const solarSurplus = Math.max(0, totalSolarPotentialKw - demandKw);
  let batteryKw = 0;
  if (state.capacityKwh > 0 && state.powerKw > 0) {
    if (remaining > 0 && state.energyKwh > 0) {
      batteryKw = Math.min(remaining, state.powerKw, state.energyKwh * 0.9 / hours);
      state.energyKwh = Math.max(0, state.energyKwh - batteryKw * hours / 0.9);
      remaining -= batteryKw;
    } else if (solarSurplus > 0 && state.energyKwh < state.capacityKwh) {
      const chargeKw = Math.min(solarSurplus, state.powerKw, (state.capacityKwh - state.energyKwh) / (hours * 0.9));
      batteryKw = -chargeKw;
      state.energyKwh = Math.min(state.capacityKwh, state.energyKwh + chargeKw * hours * 0.9);
    }
  }
  const providerBatteries = providerAvailable
    ? providerAssets.filter((asset) => asset.assetType === 'BATTERY_STORAGE' &&
        !['OFFLINE', 'FAULT', 'STANDBY'].includes(asset.status) &&
        Number(asset.metadata?.energyCapacityKwh) > 0 && asset.batteryChargePct != null)
    : [];
  const providerBatteryCapacityKwh = providerBatteries.reduce((sum, asset) => sum + Number(asset.metadata.energyCapacityKwh), 0);
  const providerBatteryPowerKw = providerBatteries.reduce((sum, asset) => sum + Math.max(0, Number(asset.capacityKw || 0)), 0);
  let providerBatteryEnergyKwh = providerBatteries.reduce((sum, asset) =>
    sum + Number(asset.metadata.energyCapacityKwh) * Number(asset.batteryChargePct) / 100, 0);
  const providerSolarSurplusKw = Math.max(0, providerSolarPotentialKw - Math.max(0, demandKw - solarKw) - Math.max(0, -batteryKw));
  let providerBatteryKw = 0;
  if (providerBatteryCapacityKwh > 0 && providerBatteryPowerKw > 0 && remaining > 0 && providerBatteryEnergyKwh > 0) {
    providerBatteryKw = Math.min(remaining, providerBatteryPowerKw, providerBatteryEnergyKwh * 0.9 / hours);
    providerBatteryEnergyKwh = Math.max(0, providerBatteryEnergyKwh - providerBatteryKw * hours / 0.9);
    remaining -= providerBatteryKw;
  } else if (providerBatteryCapacityKwh > 0 && providerBatteryPowerKw > 0 && providerSolarSurplusKw > 0 && providerBatteryEnergyKwh < providerBatteryCapacityKwh) {
    providerBatteryKw = -Math.min(providerSolarSurplusKw, providerBatteryPowerKw, (providerBatteryCapacityKwh - providerBatteryEnergyKwh) / (hours * 0.9));
    providerBatteryEnergyKwh = Math.min(providerBatteryCapacityKwh, providerBatteryEnergyKwh - providerBatteryKw * hours * 0.9);
  }
  if (providerBatteryCapacityKwh > 0) {
    const providerBatterySocPct = providerBatteryEnergyKwh / providerBatteryCapacityKwh * 100;
    for (const asset of providerBatteries) asset.batteryChargePct = providerBatterySocPct;
  }
  const generators = assets.filter((asset) =>
    ['DIESEL_GENERATOR', 'NATURAL_GAS_GENERATOR'].includes(asset.assetType) &&
    !['OFFLINE', 'FAULT', 'STANDBY'].includes(asset.status) &&
    ((asset.metadata?.fuelLevelLitres ?? asset.fuelLevelLitres) == null || Number(asset.metadata?.fuelLevelLitres ?? asset.fuelLevelLitres) > 0)
  );
  const generatorKw = Math.min(remaining, generators.reduce((sum, asset) => sum + Number(asset.capacityKw || 0), 0));
  remaining -= generatorKw;
  const facilityLimitKw = facilityConnectionCapacityKw(facility?.gridConnection);
  const providerGenerators = providerAssets.filter((asset) =>
    ['DIESEL_GENERATOR', 'NATURAL_GAS_GENERATOR'].includes(asset.assetType) &&
    !['OFFLINE', 'FAULT', 'STANDBY'].includes(asset.status) &&
    (asset.fuelLevelLitres == null || Number(asset.fuelLevelLitres) > 0)
  );
  const providerGeneratorCapacityKw = providerGenerators.reduce((sum, asset) => sum + Math.max(0, Number(asset.capacityKw || 0)), 0);
  const providerGridCapacityKw = providerAssets
    .filter((asset) => asset.assetType === 'GRID_CONNECTION' && !['OFFLINE', 'FAULT', 'STANDBY'].includes(asset.status))
    .reduce((sum, asset) => sum + Math.max(0, Number(asset.capacityKw || 0)), 0);
  const providerAssetCapacityKw = providerSolarPotentialKw + providerBatteryPowerKw + providerGeneratorCapacityKw + providerGridCapacityKw;
  const declaredPlanCapacityKw = Number(facility?.providerTariffPlan?.maxGridCapacityKw || 0);
  const providerPlanCapacityKw = declaredPlanCapacityKw > 0 ? declaredPlanCapacityKw : providerAssetCapacityKw;
  const providerSolarKw = Math.min(providerSolarPotentialKw, Math.max(0, demandKw - solarKw));
  const providerImportCapKw = Math.min(providerPlanCapacityKw, ...(facilityLimitKw > 0 ? [facilityLimitKw] : []));
  const providerRemainingLimitKw = Math.max(0, providerImportCapKw - providerSolarKw - Math.max(0, providerBatteryKw));
  const providerGeneratorKw = Math.min(
    remaining,
    providerRemainingLimitKw,
    providerGenerators.reduce((sum, asset) => sum + Math.max(0, Number(asset.capacityKw || 0)), 0)
  );
  remaining -= providerGeneratorKw;
  const providerGridImportKw = Math.min(remaining, Math.max(0, providerRemainingLimitKw - providerGeneratorKw), providerGridCapacityKw);
  remaining -= providerGridImportKw;
  const providerSupplyKw = Math.max(0, providerBatteryKw) + providerGeneratorKw + providerGridImportKw;
  const gridAssets = assets.filter((asset) => asset.assetType === 'GRID_CONNECTION' && !['OFFLINE', 'FAULT', 'STANDBY'].includes(asset.status));
  // gridConnection stores the facility's requested/estimated service limit. It
  // does not prove that a utility connection exists. Only an explicitly
  // configured online grid asset may supply power outside an approved provider.
  const gridConfigured = gridAssets.length > 0;
  const gridAvailable = gridConfigured;
  const gridCapacity = gridAssets.reduce((sum, asset) => sum + Number(asset.capacityKw || 0), 0);
  const gridImportKw = gridAvailable ? Math.min(remaining, gridCapacity || remaining) : 0;
  const unservedKw = Math.max(0, remaining - gridImportKw);
  return {
    solarKw: Math.min(demandKw, totalSolarPotentialKw),
    solarGenerationKw: totalSolarPotentialKw,
    providerSolarKw,
    providerGeneratorKw,
    providerGridImportKw,
    providerBatteryKw,
    providerBatterySocPct: providerBatteryCapacityKwh > 0 ? providerBatteryEnergyKwh / providerBatteryCapacityKwh * 100 : null,
    batteryKw,
    batterySocPct: state.capacityKwh ? round(state.energyKwh / state.capacityKwh * 100) : null,
    generatorKw,
    providerSupplyKw,
    providerAvailable,
    gridImportKw,
    gridAvailable,
    unservedKw,
  };
}

export async function buildFacilityLiveEstimate(facility, assets) {
  const hasLocationWeather = facility.latitude != null && facility.longitude != null;
  const weather = hasLocationWeather
    ? await getWeatherForecast({ latitude: facility.latitude, longitude: facility.longitude, timeZone: facility.timeZone })
    : fallbackWeather(facility.timeZone || 'UTC');
  const current = weather.current;
  const now = new Date();
  const localTimeToDate = (time) => new Date(Date.parse(`${time}:00Z`) - Number(weather.utc_offset_seconds || 0) * 1000);
  const currentDate = current?.time ? localTimeToDate(current.time.slice(0, 16)) : now;
  const currentLoad = loadPower(facility, assets, current, currentDate);
  const currentSolarKw = solarOutputKw(assets, current.shortwave_radiation, current.is_day);
  const batteryAssets = assets.filter((asset) => asset.assetType === 'BATTERY_STORAGE' && !['OFFLINE', 'FAULT', 'STANDBY'].includes(asset.status));
  const batteryCapacityKwh = batteryAssets.reduce((sum, asset) => sum + Number(asset.metadata?.energyCapacityKwh || 0), 0);
  const initialEnergyKwh = batteryCapacityKwh > 0
    ? batteryAssets.reduce((sum, asset) => sum + Number(asset.metadata?.energyCapacityKwh || 0) * Number(asset.batteryChargePct || 0) / 100, 0)
    : 0;
  const state = {
    capacityKwh: batteryCapacityKwh,
    energyKwh: initialEnergyKwh,
    powerKw: batteryAssets.reduce((sum, asset) => sum + Number(asset.capacityKw || 0), 0),
  };
  const currentState = { ...state };
  const currentDispatch = currentLoad.demandKw == null
    ? null
    : dispatchHour(currentLoad.demandKw, currentSolarKw, assets, currentState, 1 / 6, facility, current.shortwave_radiation, current.is_day);

  const hourlyFacility = facility?.provider?.supplyAssets
    ? { ...facility, provider: { ...facility.provider, supplyAssets: structuredClone(facility.provider.supplyAssets) } }
    : facility;
  const hourly = weather.hourly;
  const currentHourKey = String(current?.time || '').slice(0, 13);
  let startIndex = hourly?.time?.findIndex((time) => time.slice(0, 13) >= currentHourKey) ?? 0;
  if (startIndex < 0) startIndex = 0;
  const series = [];
  for (let offset = 0; offset < 24; offset += 1) {
    const index = startIndex + offset;
    if (!hourly?.time?.[index]) break;
    const date = localTimeToDate(hourly.time[index].slice(0, 16));
    const point = {
      temperature_2m: hourly.temperature_2m?.[index] ?? current.temperature_2m,
      cloud_cover: hourly.cloud_cover?.[index] ?? current.cloud_cover,
      shortwave_radiation: hourly.shortwave_radiation?.[index] ?? 0,
      is_day: hourly.is_day?.[index] ?? 0,
    };
    const load = loadPower(hourlyFacility, assets, point, date);
    const solarKw = solarOutputKw(assets, point.shortwave_radiation, point.is_day);
    const dispatch = load.demandKw == null ? null : dispatchHour(load.demandKw, solarKw, assets, state, 1, hourlyFacility, point.shortwave_radiation, point.is_day);
    series.push({
      time: hourly.time[index],
      temperatureC: point.temperature_2m,
      cloudCoverPct: point.cloud_cover,
      solarRadiationWm2: point.shortwave_radiation,
      isDay: Boolean(point.is_day),
      demandKw: load.demandKw,
      ...(dispatch ?? {}),
    });
  }

  return {
    available: true,
    estimateType: hasLocationWeather ? 'WEATHER_AND_INVENTORY_MODEL' : 'INVENTORY_WITH_ASSUMED_WEATHER',
    generatedAt: now.toISOString(),
    cityName: facility.cityName,
    providerName: facility.provider?.name ?? null,
    timeZone: weather.timezone || facility.timeZone,
    weather: {
      time: current.time,
      temperatureC: current.temperature_2m,
      relativeHumidityPct: current.relative_humidity_2m,
      cloudCoverPct: current.cloud_cover,
      solarRadiationWm2: current.shortwave_radiation,
      isDay: Boolean(current.is_day),
      weatherCode: current.weather_code,
      attribution: hasLocationWeather ? 'Open-Meteo forecast model' : 'Default weather assumption (no facility city set)',
    },
    current: {
      demandKw: currentLoad.demandKw,
      demandBasis: currentLoad.loadBasis,
      scheduleOpen: currentLoad.scheduleOpen,
      ...(!currentDispatch ? {} : currentDispatch),
    },
    hourly: series,
    assumptions: [
      'Weather-based modeled estimate, not a meter reading.',
      ...(hasLocationWeather ? [] : ['No city is set; temperature and daytime sunlight use a generic fallback until a facility location is selected.']),
      'Solar output is zero at night and uses daytime shortwave radiation with installed kW capacity and a generic 82% system factor.',
      'Facility load uses inventory ratings, operating hours, a general load factor, and temperature-dependent HVAC assumptions.',
      'An Online facility grid asset is assumed available; provider supply is limited by its declared sources and contract, but no EDL or private-provider outage feed is connected.',
      'Battery charge starts from the inventory value and is projected forward; no live battery-management telemetry is connected.',
    ],
  };
}
