import { scaleProviderAssets } from './providerAllocation.js';
import { getWeatherForecast } from './weatherService.js';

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

export function loadPower(facility, assets, weatherPoint, date) {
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
  const loads = activeAssets(assets, 'EQUIPMENT_LOAD');
  // The zone estimate stands in for missing load records, not for loads that are switched off.
  if (!assets.some((asset) => asset.assetType === 'EQUIPMENT_LOAD')) {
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
  const capacity = totalCapacityKw(activeAssets(assets, 'SOLAR_PANELS'));
  return Math.max(0, Math.min(capacity, capacity * Math.max(0, Number(radiationWm2 || 0)) / 1000 * 0.82));
}

const INACTIVE_STATUSES = ['OFFLINE', 'FAULT', 'STANDBY'];
export const GENERATOR_TYPES = ['DIESEL_GENERATOR', 'NATURAL_GAS_GENERATOR'];

// Facility assets keep fuel in metadata; provider sources keep it on the source.
export const fuelLevelLitres = (asset) => asset.fuelLevelLitres ?? asset.metadata?.fuelLevelLitres ?? null;

export function activeAssets(assets, ...types) {
  return assets.filter((asset) =>
    types.includes(asset.assetType) && !INACTIVE_STATUSES.includes(asset.status) &&
    (!GENERATOR_TYPES.includes(asset.assetType) || fuelLevelLitres(asset) == null || Number(fuelLevelLitres(asset)) > 0));
}

export const activeGenerators = (assets) => activeAssets(assets, ...GENERATOR_TYPES);
export const totalCapacityKw = (assets) => assets.reduce((sum, asset) => sum + Math.max(0, Number(asset.capacityKw || 0)), 0);

export const modelledBatteries = (assets) => activeAssets(assets, 'BATTERY_STORAGE').filter((asset) => Number(asset.metadata?.energyCapacityKwh) > 0);

export function batteryState(assets) {
  const batteries = modelledBatteries(assets);
  const capacity = (asset) => Number(asset.metadata.energyCapacityKwh);
  return {
    capacityKwh: batteries.reduce((sum, asset) => sum + capacity(asset), 0),
    energyKwh: batteries.reduce((sum, asset) => sum + capacity(asset) * Number(asset.batteryChargePct || 0) / 100, 0),
    powerKw: totalCapacityKw(batteries),
  };
}

function dischargeBattery(state, wantedKw, hours) {
  const kw = Math.max(0, Math.min(wantedKw, state.powerKw, state.energyKwh * 0.9 / hours));
  state.energyKwh = Math.max(0, state.energyKwh - kw * hours / 0.9);
  return kw;
}

function chargeBattery(state, availableKw, hours) {
  const kw = Math.max(0, Math.min(availableKw, state.powerKw, (state.capacityKwh - state.energyKwh) / (hours * 0.9)));
  state.energyKwh = Math.min(state.capacityKwh, state.energyKwh + kw * hours * 0.9);
  return kw;
}

// "Estimated building demand … approx. X kW" is this facility's own load
// estimate, not a limit on what the connection can carry.
export function facilityServiceLimitKw(connection = '') {
  if (/^\s*estimated building demand/i.test(String(connection))) return Infinity;
  const limit = Number(String(connection).match(/approx\.\s*([\d.]+)\s*kW/i)?.[1]);
  return limit > 0 ? limit : Infinity;
}

const socPct = (state) => (state.capacityKwh > 0 ? state.energyKwh / state.capacityKwh * 100 : null);

// Order: solar, batteries, facility generators, provider generators, grid.
// `battery` and `providerBattery` are updated in place by this step.
export function dispatchHour({ demandKw, weatherPoint, assets, providerAssets, battery, providerBattery, hours, facility }) {
  const ownSolarKw = solarOutputKw(assets, weatherPoint.shortwave_radiation, weatherPoint.is_day);
  const providerSolarPotentialKw = solarOutputKw(providerAssets, weatherPoint.shortwave_radiation, weatherPoint.is_day);
  const planLimitKw = Number(facility.providerTariffPlan?.maxGridCapacityKw || 0) || Infinity;
  let providerLimitKw = Math.min(planLimitKw, facilityServiceLimitKw(facility.gridConnection));
  let remaining = demandKw;
  const serve = (availableKw) => {
    const kw = Math.max(0, Math.min(remaining, availableKw));
    remaining -= kw;
    return kw;
  };
  const serveFromProvider = (availableKw) => {
    const kw = serve(Math.min(availableKw, providerLimitKw));
    providerLimitKw -= kw;
    return kw;
  };

  const ownSolarUsedKw = serve(ownSolarKw);
  const providerSolarKw = serveFromProvider(providerSolarPotentialKw);
  let batteryKw;
  let providerSolarStoredKw = 0;
  if (remaining > 0) {
    batteryKw = dischargeBattery(battery, remaining, hours);
    remaining -= batteryKw;
  } else {
    const ownSurplusKw = ownSolarKw - ownSolarUsedKw;
    const providerSurplusKw = Math.min(providerSolarPotentialKw - providerSolarKw, providerLimitKw);
    const chargeKw = chargeBattery(battery, ownSurplusKw + providerSurplusKw, hours);
    providerSolarStoredKw = Math.max(0, chargeKw - ownSurplusKw);
    providerLimitKw -= providerSolarStoredKw;
    batteryKw = chargeKw ? -chargeKw : 0;
  }

  const providerEnergyBeforeKwh = providerBattery.energyKwh;
  let providerBatteryKw = 0;
  if (remaining > 0 && providerLimitKw > 0 && providerBattery.energyKwh > 0) {
    providerBatteryKw = dischargeBattery(providerBattery, Math.min(remaining, providerLimitKw), hours);
    remaining -= providerBatteryKw;
    providerLimitKw -= providerBatteryKw;
  } else {
    const chargeKw = chargeBattery(providerBattery, providerSolarPotentialKw - providerSolarKw - providerSolarStoredKw, hours);
    providerBatteryKw = chargeKw ? -chargeKw : 0;
  }

  const generatorKw = serve(totalCapacityKw(activeGenerators(assets)));
  const providerGeneratorKw = serveFromProvider(totalCapacityKw(activeGenerators(providerAssets)));
  const providerGridImportKw = serveFromProvider(totalCapacityKw(activeAssets(providerAssets, 'GRID_CONNECTION')));
  // Only an online grid asset proves a utility connection outside a provider.
  const gridAssets = activeAssets(assets, 'GRID_CONNECTION');
  const gridImportKw = serve(totalCapacityKw(gridAssets));
  const providerSupplyKw = providerSolarKw + providerSolarStoredKw + Math.max(0, providerBatteryKw) + providerGeneratorKw + providerGridImportKw;
  return {
    solarKw: ownSolarUsedKw + providerSolarKw,
    solarGenerationKw: ownSolarKw + providerSolarKw + providerSolarStoredKw,
    providerSolarKw,
    providerGeneratorKw,
    providerGridImportKw,
    providerBatteryKw,
    providerBatterySocPct: socPct(providerBattery),
    providerBatteryDeltaKwh: providerBattery.energyKwh - providerEnergyBeforeKwh,
    batteryKw,
    batterySocPct: socPct(battery),
    generatorKw,
    providerSupplyKw,
    providerAvailable: providerAssets.length > 0,
    gridImportKw,
    gridAvailable: gridAssets.length > 0,
    purchasedKw: providerSupplyKw + gridImportKw,
    unservedKw: remaining,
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
  const providerAssets = facility.providerConnectionStatus === 'APPROVED' && facility.providerId
    ? scaleProviderAssets(facility.provider?.supplyAssets, facility.providerShare)
    : [];
  const dispatch = (demandKw, weatherPoint, battery, providerBattery, hours) => demandKw == null
    ? null
    : dispatchHour({ demandKw, weatherPoint, assets, providerAssets, battery, providerBattery, hours, facility });
  // The live step and the 24-hour projection each start from the stored charge.
  const currentDispatch = dispatch(currentLoad.demandKw, current, batteryState(assets), batteryState(providerAssets), 1 / 6);
  const battery = batteryState(assets);
  const providerBattery = batteryState(providerAssets);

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
    const load = loadPower(facility, assets, point, date);
    series.push({
      time: hourly.time[index],
      temperatureC: point.temperature_2m,
      cloudCoverPct: point.cloud_cover,
      solarRadiationWm2: point.shortwave_radiation,
      isDay: Boolean(point.is_day),
      demandKw: load.demandKw,
      ...(dispatch(load.demandKw, point, battery, providerBattery, 1) ?? {}),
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
