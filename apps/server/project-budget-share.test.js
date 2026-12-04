// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { startServer, hasTmux, ATLAS, ORBIT } from "./test-support/real-server.js";

test("budget of a shared project: editable with write access, clear 403 for read-only, not found outside the share", { skip: !hasTmux, timeout: 180_000 }, async (t) => {
  const { alex, sam, kim } = await startServer(t);
  const item = { name: "Hébergement", amount: 12, cadence: "monthly", kind: "subscription", category: "SaaS / API", billingDay: 5 };
  const added = await sam("POST", `/api/projects/${ATLAS}/budget/items`, { json: item });
  assert.equal(added.status, 201, JSON.stringify(added.data));
  const id = added.data.item.id;
  assert.equal((await sam("PATCH", `/api/projects/${ATLAS}/budget/items/${id}`, { json: { amount: 15 } })).data.item.amount, 15);
  const refused = await kim("POST", `/api/projects/${ATLAS}/budget/items`, { json: item });
  assert.equal(refused.status, 403);
  assert.match(refused.data.error, /read-only/);
  assert.equal((await kim("DELETE", `/api/projects/${ATLAS}/budget/items/${id}`)).status, 403);
  assert.equal((await kim("GET", `/api/projects/${ATLAS}/budget`)).data.budget.items.length, 1);
  assert.equal((await sam("POST", `/api/projects/${ORBIT}/budget/items`, { json: item })).status, 404);
  assert.equal((await sam("DELETE", `/api/projects/${ATLAS}/budget/items/${id}`)).status, 200);
  assert.equal((await alex("GET", `/api/projects/${ATLAS}/budget`)).data.budget.items.length, 0);
});
