// SPDX-License-Identifier: AGPL-3.0-only
const FORECAST_URL = "https://api.open-meteo.com/v1/forecast";
const CURRENT_FIELDS = "temperature_2m,apparent_temperature,weather_code,is_day";
const FORECAST_CACHE_MS = 10 * 60 * 1000;
const FORECAST_CACHE_MAX_ENTRIES = 100;
const FORECAST_TIMEOUT_MS = 5000;
const COORDINATE_DECIMALS = 2;

// About 1 km: enough for the weather, and neither stored nor sent to Open-Meteo more precisely.
export function coarseCoordinate(value) {
  return Math.round(Number(value) * 100) / 100;
}

export function validPosition(latitude, longitude) {
  return Number.isFinite(latitude) && Number.isFinite(longitude) && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180;
}

// Current conditions from Open-Meteo, cached per rounded position in a bounded map (oldest entry evicted first).
export class WeatherForecast {
  constructor({ fetchImpl = fetch, now = () => Date.now() } = {}) {
    this.fetch = fetchImpl;
    this.now = now;
    this.cache = new Map();
  }

  async current(latitude, longitude) {
    const lat = latitude.toFixed(COORDINATE_DECIMALS);
    const lon = longitude.toFixed(COORDINATE_DECIMALS);
    const key = `${lat},${lon}`;
    const cached = this.cache.get(key);
    if (cached && this.now() - cached.cachedAt < FORECAST_CACHE_MS) return cached.payload;
    const payload = await this.fetchCurrent(lat, lon);
    this.cache.set(key, { cachedAt: this.now(), payload });
    if (this.cache.size > FORECAST_CACHE_MAX_ENTRIES) this.cache.delete(this.cache.keys().next().value);
    return payload;
  }

  async fetchCurrent(lat, lon) {
    const url = new URL(FORECAST_URL);
    url.searchParams.set("latitude", lat);
    url.searchParams.set("longitude", lon);
    url.searchParams.set("current", CURRENT_FIELDS);
    url.searchParams.set("timezone", "auto");
    const upstream = await this.fetch(url, { signal: AbortSignal.timeout(FORECAST_TIMEOUT_MS) });
    if (!upstream.ok) throw new Error(`Weather unavailable (${upstream.status}).`);
    const data = await upstream.json();
    if (!Number.isFinite(data.current?.temperature_2m)) throw new Error("Invalid weather response.");
    return {
      temperature: data.current.temperature_2m,
      apparentTemperature: data.current.apparent_temperature,
      code: data.current.weather_code,
      isDay: data.current.is_day === 1,
      retrievedAt: new Date().toISOString(),
    };
  }
}
