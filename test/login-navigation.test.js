// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { loginNavigation } from "../apps/web/src/login-navigation.js";

test("bank callbacks, agent links and explicitly requested other views survive login", () => {
  for (const search of ["?view=finances&bank=connected", "?view=finances&bankError=refused", "?session=agent-1", "?view=groceries", "?view=settings"]) assert.equal(loginNavigation(search).explicit, true);
});
