// SPDX-License-Identifier: AGPL-3.0-only
// Mocked `/api/**` for specs that render the real app without a server.

const REPLY = Symbol("reply");

/** Answer with another status than 200 from a `respond` callback. */
export const reply = (status, body = {}) => ({ [REPLY]: true, status, body });

const DEFAULT_PROFILE = { id: "owner", name: "Alex", theme: "noyau", primary: true, hasPassword: true };

function fulfillJson(route, body, status = 200) {
  return route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
}

/**
 * Signed-in shell: session, profiles, sessions and projects, then `respond(path, route, url)` for the rest.
 * `respond` returns a JSON body, `reply(status, body)`, or undefined for the defaults (`{}` with 200).
 */
export function mockApi(page, { profile = DEFAULT_PROFILE, sessions = [], projects = [], quotas = {}, assistants = {}, respond } = {}) {
  return routeApi(page, {
    "/api/auth/session": { authenticated: true, profile },
    "/api/profiles": { profiles: [profile], activeProfileId: profile.id },
    "/api/sessions": { sessions, quotas, assistants },
    "/api/projects": { projects },
  }, respond);
}

/** Signed-out app: the session answers 401 and the sign-in screen shows; `respond` as in `mockApi`. */
export function mockSignedOutApi(page, { respond } = {}) {
  return routeApi(page, {
    "/api/auth/session": reply(401, { error: "Non autorisé" }),
    "/api/auth/profiles": { profiles: [], picker: false, signup: "closed", setupNeeded: false },
  }, respond);
}

function routeApi(page, defaults, respond) {
  return page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    const answer = (respond ? await respond(url.pathname, route, url) : undefined) ?? defaults[url.pathname] ?? {};
    if (answer[REPLY]) return fulfillJson(route, answer.body, answer.status);
    return fulfillJson(route, answer);
  });
}
