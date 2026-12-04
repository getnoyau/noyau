// SPDX-License-Identifier: AGPL-3.0-only
import { WeatherForecast, coarseCoordinate, validPosition } from "../weather/open-meteo.js";
import { createRouter } from "./router.js";

export function weatherRoutes({ primaryProfileId, providerState, forecast = new WeatherForecast() }) {
  const router = createRouter();
  // The last position is one person's location: each account keeps its own (the primary keeps the legacy key).
  const positionKey = (profileId) => (profileId === primaryProfileId ? "weather" : `weather:${profileId}`);
  // Without geolocation (local http, permission refused on iOS) start from the last known position, else the configured one.
  const fallbackPosition = (key) => providerState.get(key) || {
    latitude: Number(process.env.NOYAU_WEATHER_LATITUDE),
    longitude: Number(process.env.NOYAU_WEATHER_LONGITUDE),
  };

  router.get("/api/weather", async (request, response, next) => {
    try {
      const asked = request.query.latitude !== undefined || request.query.longitude !== undefined;
      const key = positionKey(request.profile.id);
      const fallback = fallbackPosition(key);
      const latitude = coarseCoordinate(asked ? request.query.latitude : fallback.latitude);
      const longitude = coarseCoordinate(asked ? request.query.longitude : fallback.longitude);
      if (!validPosition(latitude, longitude)) {
        // No known position: the home page simply shows no weather.
        if (asked) return response.status(400).json({ error: "Unknown weather location." });
        return response.json({ unavailable: true });
      }
      if (asked) await providerState.set(key, { latitude, longitude, updatedAt: new Date().toISOString() });
      response.json(await forecast.current(latitude, longitude));
    } catch (error) {
      next(error);
    }
  });
  return router;
}
