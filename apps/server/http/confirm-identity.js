// SPDX-License-Identifier: AGPL-3.0-only
const fail = (statusCode, message, extra = {}) => Object.assign(new Error(message), { statusCode, ...extra });

/**
 * Asks again for the password or a passkey before an action that outlives the session or changes the server:
 * a stolen session cookie alone must not be enough. `name` keeps the attempts of each action apart; `accepts` may turn down
 * a passkey that proves nothing for this action.
 */
export function createIdentityCheck({ name, profiles, passkeys = null, secret, throttle, rp, accepts = () => true }) {
  const methods = (profileId) => ({ password: Boolean(profiles.getPublic(profileId)?.hasPassword), passkeys: passkeys?.list(profileId).length || 0 });

  async function passkeyOptions(request) {
    if (!passkeys || !methods(request.profile.id).passkeys) throw fail(400, "No passkey on this account.");
    return passkeys.authenticationOptions({ profileId: request.profile.id, rpID: rp(request).rpID });
  }

  async function confirm(request) {
    const remote = `${name}:${request.ip || request.socket.remoteAddress || "unknown"}`;
    const retry = throttle.retryAfter(remote);
    if (retry) throw fail(429, "Too many attempts. Try again later.", { retryAfter: retry });
    const { password, passkey } = request.body || {};
    let ok = false;
    if (typeof password === "string" && password) ok = Boolean(profiles.authenticate(password, request.profile.id, secret));
    else if (passkey && passkeys) {
      const identity = await passkeys.authenticate(passkey, { origin: rp(request).origin }).catch(() => null);
      ok = identity?.profileId === request.profile.id && accepts(identity);
    }
    if (!ok) {
      throttle.fail(remote);
      throw fail(401, "Confirmation refused: incorrect password or passkey.", { confirmRequired: true });
    }
    throttle.clear(remote);
  }
  return { methods, passkeyOptions, confirm };
}
