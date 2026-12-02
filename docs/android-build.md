# Compiler l'app Android

| Sortie | Commande | Usage |
|---|---|---|
| APK de débogage | `node scripts/build-mobile.mjs android` | Installation directe sur un téléphone |
| AAB signé | `node scripts/build-mobile.mjs android --aab` | Envoi au Play Store (Play Console), profil `--store` implicite |

Les deux font le build web, la version (`package.json` → `versionCode`/`versionName`), les icônes et `cap sync`. Le binaire sort dans `.data/mobile-builds/` ; `--share` le dépose dans les Fichiers partagés.

## Prérequis

- SDK Android : `ANDROID_HOME` (par défaut `~/Android/Sdk`), JDK 21.
- `npm ci --include=dev` (suit `package-lock.json`).

Sortie App Store et Play, conformité, ce que fait le fondateur : `docs/store/release.md`.

## Clé d'envoi Play Store

Une seule fois, hors du dépôt, à garder avec sa sauvegarde (la perdre bloque les mises à jour tant que Google n'a pas réinitialisé la clé d'envoi) :

```sh
keytool -genkeypair -keystore ~/noyau-keys/upload.jks -alias upload -keyalg RSA -keysize 4096 -validity 10000
```

Puis l'une des deux sources (les variables gagnent) :

| Variable | Clé de `android/keystore.properties` |
|---|---|
| `NOYAU_ANDROID_KEYSTORE` | `storeFile` (chemin relatif à `android/` accepté) |
| `NOYAU_ANDROID_KEYSTORE_PASSWORD` | `storePassword` |
| `NOYAU_ANDROID_KEY_ALIAS` | `keyAlias` |
| `NOYAU_ANDROID_KEY_PASSWORD` | `keyPassword` |

`android/keystore.properties`, `*.jks` et `*.keystore` sont ignorés par git. Sans ces quatre valeurs, `--aab` s'arrête et nomme ce qui manque, sans afficher aucune valeur ; l'APK de débogage reste possible.

## Profil Play Store

- `--aab` implique `--store` : aucun serveur intégré (QR, adresse ou démo au premier écran), téléchargements APK masqués.
- `android/app/src/release/AndroidManifest.xml` retire `REQUEST_INSTALL_PACKAGES` et `SCHEDULE_EXACT_ALARM` (permissions restreintes par Play). L'APK de débogage les garde pour la mise à jour directe.
- Fiche, Data safety, visuels : `docs/store/`.

## Play Console

1. Créer l'app, identifiant `com.getnoyau.app`, activer la signature d'app par Google Play.
2. Envoyer `noyau-<version>-android.aab` en test interne, puis promouvoir.
3. Chaque envoi demande une version supérieure dans `package.json` (le `versionCode` en découle).
4. Mises à jour : l'app interroge Play (mise à jour dans l'app) et propose de l'installer ; pour forcer une mise à jour immédiate, régler la priorité de mise à jour de la version (API Play Developer, `inAppUpdatePriority` 4 ou 5). Détails : `docs/store/release.md`.

Pour iPhone : `docs/ios-build.md`.
