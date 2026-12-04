# Compiler l'app iPhone sur un Mac

Le projet `apps/mobile/ios/` est préparé et vérifié sous Linux (`test/ios-project.test.js`) mais n'a jamais été compilé ici : la première compilation se fait sur un Mac.

## Prérequis

| Élément | Détail |
|---|---|
| Mac | macOS récent avec Xcode 16 ou plus (Capacitor 7) |
| Node | même version que le serveur, `npm ci --include=dev` |
| Compte Apple | Apple Developer Program (payant) : l'app déclare les notifications push, refusées aux équipes gratuites |
| iPhone | branché en USB ou sur le même Wi-Fi, mode développeur activé (Réglages > Confidentialité et sécurité) |

Aucun certificat, profil, identifiant d'équipe ni clé APNs ne va dans le dépôt.

## Étapes

```sh
git clone <dépôt> noyau && cd noyau
npm ci --include=dev                               # suit package-lock.json
node scripts/build-mobile.mjs ios --prepare-only   # build web, version, icône, cap sync
open apps/mobile/ios/App/App.xcodeproj
```

Dans Xcode : cible **App** > Signing & Capabilities > choisir l'équipe, garder « Automatically manage signing ». Choisir l'iPhone puis Run.

En ligne de commande (archive signée + IPA « development » pour les iPhone enregistrés de l'équipe) :

```sh
APPLE_TEAM_ID=ABCDE12345 node scripts/build-mobile.mjs ios --share
```

- `apps/mobile/ios/ExportOptions.example.plist` sert par défaut. Pour TestFlight, copier ce fichier hors du dépôt avec `method` = `app-store-connect` et le passer dans `NOYAU_IOS_EXPORT_OPTIONS`.
- `--share` dépose l'IPA dans les Fichiers partagés et l'affiche dans Réglages > Application mobile.
- Adresse du serveur et autorité de certification privée : `.data/native-connection.json` (hors Git), lu au moment de `--prepare-only`.

## App Store (`--store`)

```sh
NOYAU_IOS_APP_ID=1234567890 node scripts/build-mobile.mjs ios --prepare-only --store
```

- `NOYAU_IOS_APP_ID` : identifiant numérique de l'app (App Store Connect > Informations > Apple ID). Sans lui, l'app ne peut pas ouvrir sa fiche : pas de bouton « Mettre à jour » ni « Noter » (la demande de note native reste possible). Le build prévient s'il manque.

- Aucune adresse de serveur intégrée : premier écran « Scanner le QR code », adresse, ou « Essayer la démo » (données fictives, sans serveur).
- `UIBackgroundModes` `location` retiré (App Review 2.5.4) : alertes locales seulement app ouverte. Un build sans `--store` le remet.
- Téléchargements APK/IPA masqués dans l'app.
- Archive : Xcode > Product > Archive > Distribute App > App Store Connect (signature automatique de l'équipe).
- Fiche, notes du relecteur, confidentialité : `docs/store/`.

## À vérifier sur l'iPhone

1. Premier lancement : connexion par mot de passe, puis proposition « Face ID » (ou « Touch ID » selon l'appareil).
2. Retour après plus de 5 minutes en arrière-plan : Face ID redemandé, brouillon conservé.
3. Face ID annulé : message clair, bouton « Désactiver sur cet appareil ».
4. Safari / PWA sur le nom de domaine HTTPS : clé d'accès proposée après connexion, puis connexion en un geste.
5. Notifications push : seulement après configuration APNs côté serveur (voir `docs/groceries.md`).

Détails de sécurité : `docs/native-auth.md`.

Pour Android (APK de débogage ou AAB Play Store) : `docs/android-build.md`.
