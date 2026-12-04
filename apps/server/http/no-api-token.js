// SPDX-License-Identifier: AGPL-3.0-only
// Account security (tokens, passkeys, devices, deletion) is never managed with an API token, only with a signed-in session.
export function noApiToken(request, response, next) {
  if (request.apiTokenId) return response.status(403).json({ error: "An API token cannot manage tokens." });
  next();
}
