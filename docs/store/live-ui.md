# Interface à jour dans l'app des stores

L'app des stores charge l'interface web du Noyau auquel elle est appairée, au lieu de garder celle figée au build.

## Fonctionnement

| Étape | Où |
|---|---|
| Le build écrit `dist/ui-manifest.json` (fichiers du build courant, sha256, taille, `minNativeApi`) | `scripts/ui-manifest.mjs` |
| Le serveur sert manifeste et fichiers derrière l'authentification API (`/api/mobile/ui/manifest`, `/file?path=`) | `apps/server/ui-bundle-routes.js` |
| Le serveur signe la liste des fichiers (ECDSA P-256, SHA-256) avec sa clé `.data/ui-signing-key.pem` (0600, créée au premier lancement) ; le manifeste porte `signature` et `publicKey` | `apps/server/ui-bundle-routes.js` |
| L'interface embarquée épingle la clé publique du serveur appairé (`pin`) ; l'app écrit la liste signée dans `.noyau-ui-signature` à côté des fichiers | `apps/web/src/live-ui.js` |
| Avant tout chargement (bascule, relance, retour arrière), le natif vérifie la signature avec la clé épinglée, puis la taille et le sha256 de chaque fichier ; sinon, interface embarquée | `LiveUiSignature.java`, `NoyauLiveUiPlugin.swift` (`verified`) |
| L'app télécharge par le canal de l'API (TLS épinglé en LAN, tunnel E2E Noyau Connect), vérifie chaque sha256, écrit dans `ionic_built_snapshots/ui-<id>` | `apps/web/src/live-ui.js` |
| Bascule avec le plugin WebView de Capacitor, seulement app en arrière-plan ou au clic sur « Recharger » | `main.jsx` (`reloadNow`) |
| Chien de garde natif : sans `ready()` sous 20 s, retour à l'interface précédente, puis à celle embarquée | `NoyauLiveUiPlugin` (iOS, Android) |
| Une mise à jour du binaire efface l'interface téléchargée (Capacitor, `isNewBinary`) | natif |

- Noyau Connect ne voit que du chiffré : il ne peut ni lire ni injecter de fichier, et une empreinte fausse annule tout le téléchargement.
- Interface trop récente pour le binaire (`minNativeApi` > `NATIVE_UI_API`) : l'app garde la sienne et propose la mise à jour du store.
- Signature : un fichier modifié sur le téléphone après le téléchargement, ou servi par autre chose que le serveur appairé, n'est jamais chargé. Seule l'interface embarquée épingle la clé : une interface téléchargée ne peut pas en désigner une autre.
- Clé du serveur changée (nouveau serveur, `.data` effacé) : l'app revient à son interface embarquée, qui épingle la nouvelle clé, puis retélécharge.
- Serveur trop ancien pour signer : l'app (binaire API 2) garde son interface embarquée. Un binaire API 1 ne vérifie rien : la vérification arrive avec la mise à jour du binaire.
- Hors ligne : l'interface téléchargée est un dossier local, servie comme celle embarquée.

## Règles des stores

- **Apple 2.5.2** : aucun code natif téléchargé. Seuls HTML, JS, CSS et ressources statiques, exécutés par WebKit.
- **Apple 3.3.1(B)** (anciennement 3.3.2) : code interprété admis s'il ne change pas l'objet de l'app, n'ouvre pas de boutique ni ne contourne la sécurité. L'interface reste celle de Noyau, servie par la machine de l'utilisateur.
- **Google Play, Device and Network Abuse** : pas de code exécutable natif (dex, .so) hors Play. Même périmètre que ci-dessus.
- Le profil du binaire (`native-profile.json` : `store`, `noyauHome`, `iosAppId`) est lu à l'exécution. Une interface téléchargée dans l'app des stores cache donc toujours le paiement externe et la position en arrière-plan.
- Profil inconnu sur l'origine locale de l'app : règles du store par défaut.

## À relever quand le natif change

Monter `NATIVE_UI_API` dans `NoyauLiveUiPlugin` (Swift et Java) avec le nouveau code natif. Monter `NATIVE_UI_API_REQUIRED` (`packages/shared/native-ui.js`) quand l'interface appelle une méthode que les anciens binaires n'ont pas.

## Agent HTML previews

An `html-preview` block runs in a sandboxed frame. Capacitor answers messages from any frame, so the app binary has to cut frames off first.

| Platform | Guard | What it stops |
|---|---|---|
| iOS | `NoyauFrameGuard.swift` | bridge messages and `prompt()` calls (cookies) from anything but the app's page in the main frame; a preview leaving its host page |
| Android | `FrameGuard.java` | reports whether Capacitor uses its WebMessageListener, which drops frames; removes the cookie interface every frame could call |
| Android | `NoyauWebViewClient.java` | writes through Capacitor's HTTP proxy; a frame opening another app without a tap |

- `NoyauLiveUi.info()` answers `framesIsolated` (binary API 3). The web UI runs previews only when it is `true` (`native-frame-guard.js`); older binaries, and phones whose WebView has no WebMessageListener, show the code.
- Android check, on an emulator or a phone: `gradlew :app:connectedDebugAndroidTest` (`FrameGuardTest`). The emulator needs `-gpu guest`: the software GPU crashes with this app.
- iOS check, on a Mac: `NOYAU_SWIFT_TESTS=1 node --test test/ios-frame-guard.test.js`.
- Known limit on Android: a preview can still make Capacitor's HTTP proxy send a GET with the app's cookies. It cannot read the answer.
- No "Open in browser" fallback for older binaries: the system browser knows neither the pinned certificate of a local server nor the Noyau Connect encryption key.
