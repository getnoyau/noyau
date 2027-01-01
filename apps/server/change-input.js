// SPDX-License-Identifier: AGPL-3.0-only
// Reading what an agent asks for: anything outside the closed list is refused, never ignored.
export const changeError = (message, statusCode = 400, code = "invalid-change") => Object.assign(new Error(message), { statusCode, code });
export const nothingToChange = (message) => changeError(message, 409, "nothing-to-change");
export const outdatedEffect = (effect) => Object.assign(changeError("This setting changed since the request.", 409, "outdated"), { effect });
export const isPlain = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

export function onlyKnown(value, known, where) {
  const unknown = Object.keys(value).filter((key) => !known.includes(key));
  if (unknown.length) throw changeError(`${where} cannot be asked with ${unknown.join(", ")}. Known: ${known.join(", ")}.`);
}
