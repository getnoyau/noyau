// SPDX-License-Identifier: AGPL-3.0-only
// A device signed in for less than 24 hours cannot quietly throw out the older ones: one wrong "Allow" would otherwise lock
// the owner out. It gives the password or a passkey again, the others are told, and the device that allowed it is out of its reach.
const refuse = (statusCode, code, message) => Object.assign(new Error(message), { statusCode, code, publicCode: code });

/**
 * @param {{ gate: any, devices: import("./known-device.js").KnownDevices, identityCheck: any }} deps
 */
export function createYoungDeviceGuard({ gate, devices, identityCheck }) {
  /** Known devices up the chain of approvals that led to this one. */
  const ancestors = (profileId, id) => {
    const found = new Set();
    for (let next = devices.get(profileId, id)?.approvedBy; next && !found.has(next) && devices.get(profileId, next); next = devices.get(profileId, next).approvedBy) found.add(next);
    return found;
  };
  async function youngDevice(request) {
    if (request.agentSessionId) throw refuse(403, "person-only", "Only a person signed in to this account can do this.");
    const own = await gate.deviceOf(request);
    return own && devices.isYoung(own.profileId, own.id) ? own : null;
  }
  const tooNew = () => refuse(403, "device-too-new", "This device was allowed less than 24 hours ago, so it cannot sign out the device that allowed it. Use that device, or wait.");

  return {
    /** Before a new password, which signs out every other device. The current password was asked already. */
    async beforePassword(request) {
      const own = await youngDevice(request);
      if (own && ancestors(own.profileId, own.id).size) throw tooNew();
    },
    /**
     * Before removing devices, sessions, or access they made.
     * @param {any} request
     * @param {Array<string | null | undefined> | null} targets their device numbers (unknown ones count as older), null for every other device
     */
    async beforeRemoval(request, targets) {
      const own = await youngDevice(request);
      if (!own) return;
      const above = ancestors(own.profileId, own.id);
      if (targets ? targets.some((id) => id && above.has(id)) : above.size) throw tooNew();
      const mine = new Set(devices.descendants(own.profileId, own.id));
      if (targets?.every((id) => id && mine.has(id))) return;
      if (!request.body?.password && !request.body?.passkey) throw refuse(401, "confirm-identity", "Confirm your password or a passkey: this device signed in less than 24 hours ago.");
      await identityCheck.confirm(request);
      gate.alertRemoval(own);
    },
  };
}
