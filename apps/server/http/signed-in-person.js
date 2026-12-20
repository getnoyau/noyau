// SPDX-License-Identifier: AGPL-3.0-only
// A person signed in to Noyau in their own session: never an agent, an API token, a plugin, a chat bridge or the machine key,
// which agents running on the host could read.
export function isSignedInPerson(request) {
  return Boolean(request.rawSessionToken) && !request.masterAuthenticated && !request.agentSessionId && !request.apiTokenId
    && !request.pluginApiId && !request.channelApiId && !request.headers["x-noyau-caller"];
}
