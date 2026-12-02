// SPDX-License-Identifier: AGPL-3.0-only
// The location prompt only follows the user turning the weather widget on; launches never prompt.
const GRANTED_KEY = "noyau-weather-location";
const OPTIONS = { enableHighAccuracy: false, maximumAge: 30 * 60 * 1000, timeout: 8000 };

const geolocation = () => (typeof navigator !== "undefined" ? navigator.geolocation : null);

export function currentPosition(geo = geolocation()) {
  return new Promise((resolve, reject) => {
    if (!geo) { reject(new Error("geolocation unavailable")); return; }
    geo.getCurrentPosition(({ coords }) => resolve({ latitude: coords.latitude, longitude: coords.longitude }), reject, OPTIONS);
  });
}

// Called from the switch's click: the one place allowed to show the prompt.
export async function requestWeatherLocation({ geo = geolocation(), storage = globalThis.localStorage } = {}) {
  try {
    const position = await currentPosition(geo);
    storage?.setItem(GRANTED_KEY, "1");
    return position;
  } catch {
    storage?.removeItem(GRANTED_KEY);
    return null;
  }
}

// True only when reading the position cannot show a prompt.
export async function weatherLocationGranted({ geo = geolocation(), permissions = typeof navigator !== "undefined" ? navigator.permissions : null, storage = globalThis.localStorage } = {}) {
  if (!geo) return false;
  try {
    if (permissions?.query) return (await permissions.query({ name: "geolocation" })).state === "granted";
  } catch { /* Permissions API without geolocation: fall back to the stored consent */ }
  return storage?.getItem(GRANTED_KEY) === "1";
}

export async function silentWeatherPosition(options = {}) {
  if (!await weatherLocationGranted(options)) return null;
  return currentPosition(options.geo ?? geolocation()).catch(() => null);
}
