const weatherCache = new Map();
const CACHE_MS = 10 * 60 * 1000;

async function fetchJson(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error(`Weather service returned HTTP ${response.status}`);
  return response.json();
}

export async function searchWeatherLocations(query) {
  const url = new URL('https://geocoding-api.open-meteo.com/v1/search');
  url.search = new URLSearchParams({ name: query, count: '8', language: 'en', format: 'json' }).toString();
  const payload = await fetchJson(url);
  return (payload.results ?? []).map((place) => ({
    id: `${place.id ?? place.name}-${place.latitude}-${place.longitude}`,
    name: place.name,
    admin1: place.admin1 ?? '',
    country: place.country ?? '',
    countryCode: place.country_code ?? '',
    latitude: place.latitude,
    longitude: place.longitude,
    timeZone: place.timezone || 'UTC',
  }));
}

export async function getWeatherForecast({ latitude, longitude, timeZone = 'UTC' }) {
  const key = `${latitude.toFixed(3)}:${longitude.toFixed(3)}:${timeZone}`;
  const cached = weatherCache.get(key);
  if (cached && Date.now() - cached.fetchedAt < CACHE_MS) return cached.data;

  const url = new URL('https://api.open-meteo.com/v1/forecast');
  url.search = new URLSearchParams({
    latitude: String(latitude),
    longitude: String(longitude),
    timezone: timeZone,
    forecast_days: '2',
    current: 'temperature_2m,relative_humidity_2m,cloud_cover,shortwave_radiation,is_day,weather_code',
    hourly: 'temperature_2m,relative_humidity_2m,cloud_cover,shortwave_radiation,is_day,weather_code',
  }).toString();
  const data = await fetchJson(url);
  weatherCache.set(key, { fetchedAt: Date.now(), data });
  return data;
}
