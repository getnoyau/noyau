// SPDX-License-Identifier: AGPL-3.0-only
import { tr } from "./i18n.js";
import { Capacitor, registerPlugin } from "@capacitor/core";

export const STORE_PRODUCTS = {
  monthly: "com.getnoyau.app.home.monthly",
  yearly: "com.getnoyau.app.home.yearly",
};

const NoyauBilling = registerPlugin("NoyauBilling");

export const isNativeBillingPlatform = () => {
  try {
    return Capacitor.isNativePlatform() && ["ios", "android"].includes(Capacitor.getPlatform());
  } catch {
    return false;
  }
};

export async function getStoreProducts() {
  if (!isNativeBillingPlatform()) return { available: false, products: [] };
  try {
    return await NoyauBilling.getProducts({ productIds: [STORE_PRODUCTS.monthly, STORE_PRODUCTS.yearly] });
  } catch (error) {
    return { available: false, products: [], error: error?.message || "" };
  }
}

export async function purchaseStorePlan(plan) {
  const productId = STORE_PRODUCTS[plan];
  if (!productId) throw new Error(tr("native.unknownPlan"));
  if (!isNativeBillingPlatform()) throw new Error(tr("native.appPurchasesOnlyAvailableIos"));
  return NoyauBilling.purchase({ productId });
}

export async function restoreStorePurchases() {
  if (!isNativeBillingPlatform()) return { restored: false, entitlements: [] };
  return NoyauBilling.restore();
}

// The store's receipt only counts once the relay has read it from Apple or Google and bound it to the signed-in account.
export async function subscribeInStore(client, plan) {
  const purchase = await purchaseStorePlan(plan);
  if (purchase?.pending) return { pending: true };
  return client.verifyStore(purchase);
}

export async function restoreInStore(client) {
  const { entitlements = [] } = await restoreStorePurchases();
  if (!entitlements.length) throw new Error(tr("misc.noSubscriptionRestoreStoreAccount"));
  let last = null;
  for (const item of entitlements) last = await client.verifyStore(item);
  return last;
}

// Store subscription pages: cancelling or changing plan is done there, never in the app.
export const STORE_MANAGE_URL = {
  ios: "https://apps.apple.com/account/subscriptions",
  android: "https://play.google.com/store/account/subscriptions?package=com.getnoyau.app",
};
