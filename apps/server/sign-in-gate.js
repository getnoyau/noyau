// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// One gate for every way into an account: does this sign-in open a session now or wait for an approval, which device is it,
// and who is told. The ways in and what each one does are listed in docs/device-approval.md.
import { describeAgent, maskAddress } from "./login-sessions.js";
import { FIRST_METHODS } from "./known-device.js";
import { swallow } from "./observability.js";

// These prove more than a password: a verified passkey, a secret given to that very device, a link made by an administrator
// or a brand-new account, which has no other device to ask.
const STRONG_METHODS = new Set(["passkey", "biometric", "reset", "invite", "signup", "setup", "wifi-pairing"]);
const MAX_PUSHES_PER_HOUR = 3;
const HOUR_MS = 3_600_000;
const DEVICES_URL = "/?view=settings&section=compte";

export function createSignInGate({ devices, approvals, loginSessions, fromInternet, isEnabled, addressOf, notify, credentials, now = () => Date.now() }) {
  /** @type {Map<string, number[]>} */
  const pushes = new Map();
  const mayPush = (profileId) => {
    const recent = (pushes.get(profileId) || []).filter((at) => at > now() - HOUR_MS);
    if (recent.length >= MAX_PUSHES_PER_HOUR) return false;
    pushes.set(profileId, [...recent, now()]);
    return true;
  };
  const tell = (profileId, entry, options) => { Promise.resolve().then(() => notify(profileId, { kind: "security", level: "alert", url: DEVICES_URL, ...entry }, options)).catch(swallow("sign-in-gate.notify")); };

  /** The access key also signs the cookies without a number, so for that way in only a numbered device is known. */
  const isKnown = (request, profileId, method) => (method === "access-key" ? Boolean(devices.read(request).get(profileId)) : devices.isKnown(request, profileId));

  /** Must this sign-in wait? Asked before the credentials are checked, so the answer cannot depend on them. */
  const mustWait = (request, profileId, method) => !STRONG_METHODS.has(method) && isEnabled() && fromInternet(request) && !(profileId && isKnown(request, profileId, method));

  /** What the waiting device gets, right credentials (`profileId`) or not (null). */
  const wait = (request, { profileId, method, remember = false }) => approvals.open({ profileId, method, remember, device: describeAgent(request.headers["user-agent"]), address: maskAddress(addressOf(request)) });

  /**
   * Opens the registered session of a device that is let in, and tells the owner once about a new one.
   * @param {any} request
   * @param {any} response null when the device reads no cookie (phone paired over Wi-Fi)
   */
  async function enter(request, response, profileId, { method, approvedBy = null, invitedBy = null, deviceId = null, ...session }) {
    const isFirst = FIRST_METHODS.has(method) && !devices.list(profileId).length;
    const { device, isNew } = await devices.enter(request, profileId, { method, approvedBy, deviceId, trustLegacy: method !== "access-key", address: addressOf(request), device: session.device });
    const opened = await loginSessions.create(profileId, { userAgent: request.headers?.["user-agent"], address: addressOf(request), method, ...session, deviceId: device.id });
    if (response) devices.remember(request, response, profileId, device.id);
    if (isNew) {
      const where = `${device.name} · ${device.address}`;
      // Allowed a moment ago by the owner: kept in the inbox, without ringing again, unless a device that is new itself allowed it.
      const isExpected = Boolean(approvedBy) && !devices.isYoung(profileId, approvedBy);
      if (!isFirst) tell(profileId, { title: "New device signed in", body: `${where}. Not you? Open Settings › Account and choose "It was not me".`, tag: `new-device-${device.id}` }, { push: !isExpected && mayPush(profileId) });
      if (invitedBy && invitedBy !== profileId) tell(invitedBy, { title: "Invitation used", body: `An account you invited signed in from ${where}.`, tag: `invited-device-${device.id}` }, { push: false });
    }
    return opened;
  }

  /** The device behind a signed-in request. A session from before numbered entries gets its number here. */
  async function deviceOf(request) {
    const session = request.loginSessionId ? loginSessions.get(request.loginSessionId) : null;
    if (!session || session.profileId !== request.sessionProfileId) return null;
    if (session.deviceId) return devices.get(session.profileId, session.deviceId);
    const device = await devices.adopt(request, session.profileId, session);
    await loginSessions.setDevice(request.loginSessionId, device.id);
    return device;
  }
  /** Gives a signed-in browser the cookie of its device when it lacks it. */
  async function keepKnown(request, response) {
    const device = await deviceOf(request);
    if (device && !devices.carries(request, device.profileId, device.id)) devices.remember(request, response, device.profileId, device.id);
  }

  /** Lasting access made by a device that is itself new: one wrong "Allow" must not become permanent unseen. */
  async function lastingAccess(request, label) {
    const device = await deviceOf(request);
    if (!device || !devices.isYoung(device.profileId, device.id)) return;
    tell(device.profileId, { title: `${label} added from a new device`, body: `${device.name} · ${device.address} signed in less than 24 hours ago. Not you? Open Settings › Account and choose "It was not me".`, tag: `lasting-${device.id}-${now()}` }, { push: true });
  }

  /** A new device removed older ones or their access: everyone hears about it. */
  const alertRemoval = (device) => tell(device.profileId, { title: "A new device removed access", body: `${device.name} · ${device.address} signed in less than 24 hours ago and removed another device or its access. Not you? Change your password at home or on the computer.`, tag: `removal-${device.id}-${now()}` }, { push: true });

  /** "It was not me": the device, those it let in, their sessions and every lasting access they made. */
  async function disown(profileId, deviceId, { except = null } = {}) {
    const ids = devices.descendants(profileId, deviceId).filter((id) => id !== except);
    approvals.cancel(profileId);
    await devices.voidLegacy(profileId);
    for (const id of ids) await devices.forget(profileId, id);
    let count = 0;
    for (const session of loginSessions.list(profileId)) if (ids.includes(session.deviceId) && await loginSessions.revoke(session.id)) count += 1;
    for (const revoke of credentials) await revoke(profileId, new Set(ids));
    return count;
  }

  /** New password, sign-out everywhere, account removed: only the device in use stays known. */
  async function forgetAll(profileId, { exceptSession = null } = {}) {
    approvals.cancel(profileId);
    await devices.forgetProfile(profileId, { except: exceptSession ? loginSessions.get(exceptSession)?.deviceId || null : null });
  }

  return { forgetDevice: (profileId, id) => devices.forget(profileId, id), mustWait, wait, enter, deviceOf, keepKnown, lastingAccess, alertRemoval, disown, forgetAll, collect: (secret) => approvals.collect(secret) };
}
