// SPDX-License-Identifier: AGPL-3.0-only
package com.getnoyau.app;

import com.android.billingclient.api.BillingClient;
import com.android.billingclient.api.BillingClientStateListener;
import com.android.billingclient.api.BillingFlowParams;
import com.android.billingclient.api.BillingResult;
import com.android.billingclient.api.PendingPurchasesParams;
import com.android.billingclient.api.ProductDetails;
import com.android.billingclient.api.Purchase;
import com.android.billingclient.api.PurchasesUpdatedListener;
import com.android.billingclient.api.QueryProductDetailsParams;
import com.android.billingclient.api.QueryPurchasesParams;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

// Google Play Billing: the app only buys and reports purchase tokens; the relay verifies and acknowledges them.
@CapacitorPlugin(name = "NoyauBilling")
public class NoyauBillingPlugin extends Plugin implements PurchasesUpdatedListener {
    private static final List<String> DEFAULT_PRODUCTS = Arrays.asList("com.getnoyau.app.home.monthly", "com.getnoyau.app.home.yearly");
    private BillingClient client;
    private PluginCall pendingPurchase;

    private interface Ready { void run(BillingResult result); }

    private void withClient(Ready ready) {
        if (client == null) {
            client = BillingClient.newBuilder(getContext())
                .setListener(this)
                .enablePendingPurchases(PendingPurchasesParams.newBuilder().enableOneTimeProducts().build())
                .enableAutoServiceReconnection()
                .build();
        }
        if (client.isReady()) { ready.run(BillingResult.newBuilder().setResponseCode(BillingClient.BillingResponseCode.OK).build()); return; }
        client.startConnection(new BillingClientStateListener() {
            @Override public void onBillingSetupFinished(BillingResult result) { ready.run(result); }
            @Override public void onBillingServiceDisconnected() { }
        });
    }

    private static boolean ok(BillingResult result) { return result.getResponseCode() == BillingClient.BillingResponseCode.OK; }

    private void queryDetails(List<String> ids, DetailsCallback callback) {
        List<QueryProductDetailsParams.Product> products = new ArrayList<>();
        for (String id : ids) products.add(QueryProductDetailsParams.Product.newBuilder().setProductId(id).setProductType(BillingClient.ProductType.SUBS).build());
        client.queryProductDetailsAsync(QueryProductDetailsParams.newBuilder().setProductList(products).build(),
            (result, details) -> callback.done(result, details.getProductDetailsList()));
    }

    private interface DetailsCallback { void done(BillingResult result, List<ProductDetails> details); }

    private static JSObject purchaseJson(Purchase purchase) {
        JSObject item = new JSObject();
        item.put("platform", "android");
        item.put("productId", purchase.getProducts().isEmpty() ? "" : purchase.getProducts().get(0));
        item.put("purchaseToken", purchase.getPurchaseToken());
        item.put("orderId", purchase.getOrderId());
        item.put("pending", purchase.getPurchaseState() == Purchase.PurchaseState.PENDING);
        return item;
    }

    @PluginMethod
    public void getProducts(PluginCall call) {
        List<String> ids = new ArrayList<>();
        JSArray requested = call.getArray("productIds");
        try { if (requested != null) ids.addAll(requested.<String>toList()); } catch (Exception ignored) { }
        if (ids.isEmpty()) ids.addAll(DEFAULT_PRODUCTS);
        withClient(setup -> {
            JSObject out = new JSObject();
            out.put("platform", "android");
            if (!ok(setup)) { out.put("available", false); out.put("products", new JSArray()); out.put("error", setup.getDebugMessage()); call.resolve(out); return; }
            queryDetails(ids, (result, details) -> {
                JSArray list = new JSArray();
                if (ok(result) && details != null) for (ProductDetails product : details) {
                    List<ProductDetails.SubscriptionOfferDetails> offers = product.getSubscriptionOfferDetails();
                    if (offers == null || offers.isEmpty()) continue;
                    ProductDetails.SubscriptionOfferDetails offer = preferredOffer(offers);
                    List<ProductDetails.PricingPhase> phases = offer.getPricingPhases().getPricingPhaseList();
                    JSObject item = new JSObject();
                    item.put("id", product.getProductId());
                    item.put("title", product.getName());
                    item.put("description", product.getDescription());
                    item.put("price", phases.isEmpty() ? "" : phases.get(phases.size() - 1).getFormattedPrice());
                    item.put("freeTrial", !phases.isEmpty() && phases.get(0).getPriceAmountMicros() == 0);
                    list.put(item);
                }
                out.put("available", list.length() > 0);
                out.put("products", list);
                if (!ok(result)) out.put("error", result.getDebugMessage());
                call.resolve(out);
            });
        });
    }

    // Play lists only the offers this user may take (the free trial once) next to the base plan, in no set order.
    private static ProductDetails.SubscriptionOfferDetails preferredOffer(List<ProductDetails.SubscriptionOfferDetails> offers) {
        for (ProductDetails.SubscriptionOfferDetails offer : offers) if (offer.getOfferId() != null) return offer;
        return offers.get(0);
    }

    @PluginMethod
    public void purchase(PluginCall call) {
        String productId = call.getString("productId", "");
        if (!DEFAULT_PRODUCTS.contains(productId)) { call.reject("Produit inconnu."); return; }
        if (pendingPurchase != null) { call.reject("Un achat est déjà en cours."); return; }
        withClient(setup -> {
            if (!ok(setup)) { call.reject("Google Play indisponible : " + setup.getDebugMessage()); return; }
            queryDetails(Arrays.asList(productId), (result, details) -> {
                if (!ok(result) || details == null || details.isEmpty() || details.get(0).getSubscriptionOfferDetails() == null || details.get(0).getSubscriptionOfferDetails().isEmpty()) {
                    call.reject("Abonnement Google Play introuvable.");
                    return;
                }
                ProductDetails product = details.get(0);
                BillingFlowParams params = BillingFlowParams.newBuilder()
                    .setProductDetailsParamsList(Arrays.asList(BillingFlowParams.ProductDetailsParams.newBuilder()
                        .setProductDetails(product)
                        .setOfferToken(preferredOffer(product.getSubscriptionOfferDetails()).getOfferToken())
                        .build()))
                    .build();
                getActivity().runOnUiThread(() -> {
                    pendingPurchase = call;
                    BillingResult launched = client.launchBillingFlow(getActivity(), params);
                    if (!ok(launched)) { pendingPurchase = null; call.reject("Achat impossible : " + launched.getDebugMessage()); }
                });
            });
        });
    }

    @Override
    public void onPurchasesUpdated(BillingResult result, List<Purchase> purchases) {
        PluginCall call = pendingPurchase;
        pendingPurchase = null;
        if (call == null) return;
        int code = result.getResponseCode();
        if (code == BillingClient.BillingResponseCode.USER_CANCELED) { call.reject("Achat annulé.", "cancelled"); return; }
        if (code == BillingClient.BillingResponseCode.ITEM_ALREADY_OWNED) { call.reject("Abonnement déjà acheté : utilise « Restaurer les achats ».", "already_owned"); return; }
        if (code != BillingClient.BillingResponseCode.OK || purchases == null || purchases.isEmpty()) { call.reject("Achat non abouti : " + result.getDebugMessage()); return; }
        call.resolve(purchaseJson(purchases.get(0)));
    }

    @PluginMethod
    public void restore(PluginCall call) {
        withClient(setup -> {
            if (!ok(setup)) { call.reject("Google Play indisponible : " + setup.getDebugMessage()); return; }
            client.queryPurchasesAsync(QueryPurchasesParams.newBuilder().setProductType(BillingClient.ProductType.SUBS).build(), (result, purchases) -> {
                JSArray items = new JSArray();
                if (ok(result) && purchases != null) for (Purchase purchase : purchases) if (purchase.getPurchaseState() == Purchase.PurchaseState.PURCHASED) items.put(purchaseJson(purchase));
                JSObject out = new JSObject();
                out.put("restored", items.length() > 0);
                out.put("entitlements", items);
                call.resolve(out);
            });
        });
    }
}
