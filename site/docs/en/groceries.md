# Groceries and native apps

## What is available

- Groceries tab: 256 original recipes, search by dish or ingredient, filters, favorites,
  28 new dish families, photo detail view and previous/next navigation.
  Cards load progressively in batches of 48; search and filters always cover
  the whole catalog. The images are generated illustrations, not binding
  photos of the result. The 224 new recipes share one illustration per family,
  which is stated explicitly in the detail view; these are not 256 different
  photos. The 32 original identifiers are kept.
- Daily suggestions and 7- or 14-day menus. Suggestions spread the families to vary the techniques, without repeating
  a recipe until the compatible catalog is exhausted. Each dish can be
  accepted, dismissed or replaced. Only accepted dishes feed the shopping list.
- Household portions, dietary exclusions, indicative budget and private address
  per profile. Confirm the household before accepting a first meal. The initial
  values (2 people, 80 euros per period, dinners) can be changed and are not
  inferred personal information. No street number in the code.
- Aggregated list, extra products and pantry: partial stock or an
  "Already have / don't buy" checkbox, with immediate recalculation.
- Comparison of one or two stores, whole package sizes, fees, minimums,
  immediate discounts, and deferred loyalty benefits kept separate from the amount to pay.
- CSV imports of price surveys and purchases through the templates shown in
  the interface; frequent products come from at least two imported
  orders, never from an invented history.
- ICS calendar export with Europe/Paris times and daylight saving changes;
  optional local reminders in the native app, even without network.

Allergen filters do not replace checking the labels, ingredients and
traces of each product. Unknown ingredient lists are excluded when an
allergy is declared; no medical guarantee is provided.

## Prices and retailers: explicit limits

Catalog costs are **consumption estimates**, not quotes from
Carrefour, E.Leclerc or Picnic. No retailer account is connected and no
partner cart-creation API is configured. There is no universal automatic
reader for flyers and no automatic retrieval of orders.

The user can import sourced prices or read a public official product
page. The JSON-LD reader is limited to allowed official hosts; it does not
bypass authentication or bot protection. Check the right store, product,
package size, date and promotion terms before importing.
An extracted price is not automatically matched to a quantity or a store.

Price surveys expire according to their validity date and their age (48 h by
default). An incomplete cart never gets a false store total. The search
optimizes the amount to pay among the available surveys, across two retailers at
most; if its computation limit is reached, the interface says so. It does not
promise the lowest price across all stores, nor promotions that are not there.
A future loyalty credit is never subtracted from the amount to pay today.

Minimums, fees and store/time slot eligibility must be confirmed.
Picnic is a **delivery** service, not a click-and-collect drive. Conditions depend on the location:
[Carrefour Courses](https://www.carrefour.fr/courses),
[magasins Carrefour](https://www.carrefour.fr/magasins),
[E.Leclerc Drive](https://www.leclercdrive.fr/),
[FAQ Picnic](https://picnic.app/fr/faq).

"Prepare the transfer" produces a **draft**, official links and a
list to share. The server returns `orderCreated: false`. No remote cart,
time slot, purchase or payment is made. The order still has to be checked and confirmed
with the retailer. Real connections and Apple signing remain open tasks
in the project tracker.

## Offline and sync

Recipes and images are included in the APK. After initial setup,
menus, preferences, pantry and changes stay in local storage,
separated by server and profile. Storage can be lost by uninstalling
the app or clearing its data: reconnect regularly to save
changes to the server. A shared device must be protected by the
system lock; local storage is not an encrypted hardware vault.

The Groceries queue keeps identified operations and a revision. The server
applies operations atomically and deduplicates retries. A conflict
requires an explicit choice (start again from the server or reapply the changes),
without silently deleting the queue. Network recovery and app resume
trigger an attempt; periodic sync runs
while the Groceries screen is open. **Permanent sync of a closed
app is not guaranteed**, and Noyau does not connect to the VPN automatically.

Without a VPN or a configured public endpoint, changes wait until you are back on
the local network or the VPN. The Server / VPN button lets you reconfigure
the native HTTPS host. Never disable TLS validation: use a trusted
certificate, or explicitly install the private authority on the Android device.

### Optional minimal public endpoint

After a private connection, pair the device in Groceries with a dedicated HTTPS URL
ending in `/api/mobile/groceries`. Each token is random, bound to a profile,
stored as a hash on the server, revocable and valid for 90 days. It gives
access to that profile's Groceries data (address and habits included) and to their
changes, **not to agents, terminals, administration settings or checkout**.
The native secret lives in the app's private preferences, not in Git.

The backend provides the route, but **no domain, Internet port or public proxy
is published automatically**. Once the host and its certificate are decided, the
proxy must expose only the following two exact paths to the HTTPS backend:

```nginx
# Example fragment inside a dedicated TLS server, not a complete configuration.
# Keep upstream certificate verification and adjust its name/CA.
client_max_body_size 512k;
location = /api/mobile/groceries {
    limit_except GET OPTIONS { deny all; }
    proxy_pass https://noyau_private;
    proxy_ssl_verify on;
}
location = /api/mobile/groceries/sync {
    limit_except POST OPTIONS { deny all; }
    proxy_pass https://noyau_private;
    proxy_ssl_verify on;
}
location / { return 404; }
```

Add the upstream's trusted certificate, its SNI, network limits and
logs without the Authorization header. Test: GET without a token = 401, revocation = 401,
other routes = 404. Do not expose `/api` as a whole. CORS is limited to native origins
and to the dedicated HTTPS host; rate limiting complements the proxy's own.
If the phone is lost, revoke the device from a private session.

## APK, IPA, notifications and calendar

```sh
node scripts/build-mobile.mjs android --share
node scripts/build-mobile.mjs ios --prepare-only
# On a Mac set up for signing, with secrets outside the repository (see docs/ios-build.md):
APPLE_TEAM_ID=... node scripts/build-mobile.mjs ios --share
```

Android: Java 21 and the Android SDK are required. The script currently produces a **debug-signed
test APK**, not a Play Store release. It is placed in Shared files;
the private downloads manifest only points to artifacts that were
actually produced. Do not distribute this debug key as a production
signature. A release needs a stable private key and a secure update
channel, both kept outside the repository.

iOS: Capacitor/SPM sources are prepared, but no installable IPA is produced
on Linux. A Mac with Xcode, an Apple team, and the appropriate certificates and provisioning are
required. An IPA must be signed for its distribution method (TestFlight, ad hoc,
etc.) and cannot simply be installed like an APK. No signing or installation
on a real iPhone is assumed.
The privacy manifest includes the access reasons recommended by
[Preferences](https://capacitorjs.com/docs/v7/apis/preferences) and
[Filesystem](https://capacitorjs.com/docs/v7/apis/filesystem); the final App Store
declarations still need to be checked against the distribution and the enabled services.

Groceries reminders are **local** notifications scheduled with the user's
consent. OS permissions and battery-saving policies can
delay their display; do not promise an exact alarm. The shared ICS adds
events: a new import does not automatically remove the old ones.

Native server notifications use the official channels:
[Capacitor Push Notifications v7](https://capacitorjs.com/docs/v7/apis/push-notifications),
[FCM HTTP v1](https://firebase.google.com/docs/cloud-messaging/send/v1-api),
[APNs](https://developer.apple.com/documentation/usernotifications/establishing-a-token-based-connection-to-apns).
They are **disabled until configured**:

- Android: a Firebase project for `com.getnoyau.app`, local file
  `android/app/google-services.json` (ignored by Git), private service account through
  `NOYAU_FCM_SERVICE_ACCOUNT`. Rebuild after adding the Firebase file.
- iOS: Push capability/entitlements, matching provisioning,
  `NOYAU_APNS_KEY_FILE`, `NOYAU_APNS_KEY_ID`, `NOYAU_APNS_TEAM_ID` on the server.
  `NOYAU_APNS_SANDBOX=1` for a development signature; production otherwise.
- Restart the server after configuration, then enable notifications in
  the app settings. No secret should ever be pasted into the chat.

Native sign-out removes local pairing data and tries to revoke
the devices on the server. If the server is unreachable, a revocation from
another session is still needed. The other modules stay authenticated by
the Noyau session; native WebSockets use private single-use 30 s tickets,
bound to the profile and the path.

Prompts for a **new PWA installation have been removed**. The desktop site
and existing installations remain available until the native replacement
is validated; the web service worker is kept for this compatibility.
