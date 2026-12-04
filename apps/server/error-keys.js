// SPDX-License-Identifier: AGPL-3.0-only
// Finds the catalog key of an English API message, so clients translate it: { error, messageKey, params }.
// The English text stays the source (logs, CLI, older clients); apps/web/src/locales/en.json is the catalog shared with the interface.
import { EN } from "./english-text.js";
import { createMessageKey } from "../../packages/shared/message-keys.js";

export const messageKey = createMessageKey(EN);

// Express middleware: every JSON body with a text "error" also carries its key and parameters, when the catalog has them.
export function errorKeys(request, response, next) {
  const json = response.json.bind(response);
  response.json = (body) => {
    if (body && typeof body === "object" && !Array.isArray(body) && typeof body.error === "string" && body.messageKey === undefined) {
      const found = messageKey(body.error);
      if (found) body = { ...body, ...found };
    }
    return json(body);
  };
  next();
}
