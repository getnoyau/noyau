# Facturation : Stripe (Web) et Achats Intégrés (iOS / Android)

Paiement réel actif depuis le 2 décembre 2026 (`STRIPE_ALLOW_LIVE = "yes-i-am-launching"` en production, clé `rk_live` et secret du webhook dans le coffre `NOYAU_STRIPE_LIVE_*`). Sans cette variable, le relais (`apps/connect/`) refuse toute clé Stripe autre que `sk_test_` / `rk_test_`.

## 1. Identifiants unifiés

| Formule | Prix indicatif | Stripe (`apps/connect/wrangler.toml`) | Apple App Store / Google Play |
|---|---|---|---|
| Mensuel | 7,50 € / mois (14 j d'essai) | `STRIPE_PRICE_MONTHLY` | `com.getnoyau.app.home.monthly` |
| Annuel | 75 € / an (14 j d'essai) | `STRIPE_PRICE_YEARLY` | `com.getnoyau.app.home.yearly` |

## 2. Stripe sur Internet (`relay.getnoyau.com`)

Déjà implémenté dans [apps/connect/src/billing.js](../../relay/src/billing.js) et [apps/connect/src/index.js](../../relay/src/index.js) :
- `POST /v1/billing/checkout` : session Stripe Checkout (essai gratuit unique de 14 jours, codes promo, taxe automatique optionnelle).
- `POST /v1/billing/portal` : portail client Stripe.
- `POST /v1/stripe/webhook` : vérification HMAC `stripe-signature` + idempotence D1 (`stripe_events`) + propagation immédiate vers les instances connectées (`/__entitlement`).

### Activation (mode test d'abord, puis production)

1. Créer un produit **Noyau Connect** dans Stripe avec deux prix récurrents (`7,50 €/mois` et `75 €/an`).
2. Renseigner `STRIPE_PRICE_MONTHLY` et `STRIPE_PRICE_YEARLY` dans [apps/connect/wrangler.toml](../../relay/wrangler.toml) (`[env.production.vars]`).
3. Configurer le webhook Stripe vers `https://relay.getnoyau.com/v1/stripe/webhook` avec les événements :
   - `checkout.session.completed`
   - `customer.subscription.created`
   - `customer.subscription.updated`
   - `customer.subscription.deleted`
4. Déposer les secrets Cloudflare Workers (sans jamais les commiter) :
   ```bash
   cd relay
   npx wrangler secret put STRIPE_SECRET_KEY --env production
   npx wrangler secret put STRIPE_WEBHOOK_SECRET --env production
   ```
5. Déployer le relais : `npx wrangler deploy --env production`.
6. Au lancement réel uniquement : ajouter `STRIPE_ALLOW_LIVE = "yes-i-am-launching"` et passer sur la clé live.

## 3. Apps natives (`com.getnoyau.app` — iOS & Android)

- **Bridge client** : [apps/web/src/native-billing.js](../../src/native-billing.js)
- **iOS (StoreKit 2)** : [apps/mobile/ios/App/App/NoyauBillingPlugin.swift](../../ios/App/App/NoyauBillingPlugin.swift) enregistré dans [NoyauBridgeViewController.swift](../../ios/App/App/NoyauBridgeViewController.swift).
- **Android (Play Billing)** : [NoyauBillingPlugin.java](../../android/app/src/main/java/com/getnoyau/app/NoyauBillingPlugin.java) enregistré dans [MainActivity.java](../../android/app/src/main/java/com/getnoyau/app/MainActivity.java) (ajouter `com.android.billingclient:billing` dans `apps/mobile/android/app/build.gradle` lorsque les produits Play Console seront créés).
- **Règle App Store 3.1.1** : dans l'app native iOS/Android, [apps/web/src/noyau-home-panel.jsx](../../src/noyau-home-panel.jsx) n'affiche pas de lien externe vers Stripe Checkout et passe par le bridge natif (`NoyauBilling`).

### Activation côté relais (`apps/connect/`)

- Endpoint prêt : `POST /v1/billing/store/verify`, `POST /v1/billing/apple/notifications`, `POST /v1/billing/google/rtdn`.
- Secrets à configurer au lancement store :
  - Apple : `APPLE_IAP_KEY_ID`, `APPLE_IAP_ISSUER_ID`, `APPLE_IAP_PRIVATE_KEY`
  - Google Play : `GOOGLE_PLAY_SERVICE_ACCOUNT`
