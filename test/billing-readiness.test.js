// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { STORE_PRODUCTS, handleStoreNotification, verifyStorePurchase } from "../apps/connect/src/store.js";
import { NoyauHome } from "../apps/server/noyau-home.js";
import os from "node:os";
import path from "node:path";
import fs from "node:fs/promises";

test("verifyStorePurchase validates product, platform, and blocks unconfigured store APIs", async () => {
  const account = { id: "acc_1", sub_status: "none" };
  await assert.rejects(() => verifyStorePurchase({}, account, { platform: "ios", productId: "unknown" }), /Produit store inconnu/);
  await assert.rejects(() => verifyStorePurchase({}, account, { platform: "web", productId: STORE_PRODUCTS.monthly }), /Plateforme store invalide/);
  await assert.rejects(() => verifyStorePurchase({}, account, { platform: "ios", productId: STORE_PRODUCTS.monthly, transactionId: "2000000001" }), /Apple non configurés/);
  await assert.rejects(() => verifyStorePurchase({}, account, { platform: "android", productId: STORE_PRODUCTS.yearly, purchaseToken: "tok_1" }), /Google Play non configurés/);
  const apple = { APPLE_IAP_KEY_ID: "k", APPLE_IAP_ISSUER_ID: "i", APPLE_IAP_PRIVATE_KEY: "p" };
  await assert.rejects(() => verifyStorePurchase(apple, account, { platform: "ios", transactionId: "tx_1" }), /transactionId requis/);
  // A running card subscription is managed through Stripe, not replaced by an in-app one.
  await assert.rejects(() => verifyStorePurchase(apple, { id: "acc_2", sub_status: "active", sub_source: "stripe", stripe_subscription: "sub_1" }, { platform: "ios", productId: STORE_PRODUCTS.monthly, transactionId: "2000000001" }), /Abonnement déjà actif/);
});

test("handleStoreNotification requires store credentials before accepting notifications", async () => {
  await assert.rejects(() => handleStoreNotification({}, "ios", new Request("https://relay.test/n", { method: "POST", body: "{}" })), /Apple non configurés/);
  await assert.rejects(() => handleStoreNotification({}, "android", new Request("https://relay.test/n", { method: "POST", body: "{}" })), /Google Play non configurés/);
});

test("NoyauHome exposes entitlement received on hello control frame", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "nh-entitlement-"));
  const home = new NoyauHome({ dataDir: dir, localPort: 4242, log: {} });
  home.control(JSON.stringify({ t: "hello", url: "https://demo-home.getnoyau.com", push: { ios: true, android: false }, entitlement: { active: true, status: "trialing", plan: "monthly", periodEnd: 1800000000000 } }));
  assert.deepEqual(home.status().entitlement, { active: true, status: "trialing", plan: "monthly", periodEnd: 1800000000000 });
  // The hello saves the new URL without awaiting it: removing the folder mid-write fails with ENOTEMPTY.
  const saved = () => fs.readFile(path.join(dir, "noyau-home", "state.json"), "utf8").then((text) => JSON.parse(text).url, () => null);
  for (const deadline = Date.now() + 30_000; await saved() !== "https://demo-home.getnoyau.com" && Date.now() < deadline;) await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(await saved(), "https://demo-home.getnoyau.com");
  await fs.rm(dir, { recursive: true, force: true });
});
