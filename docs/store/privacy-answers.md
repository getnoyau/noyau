# Réponses aux questionnaires de confidentialité

Build des stores : `VITE_NOYAU_HOME=1` (compte Noyau Connect chez nous). Une même liste vaut pour App Store Connect, Play Console et `apps/mobile/ios/App/App/PrivacyInfo.xcprivacy` ; `test/store-readiness.test.js` vérifie que le manifeste et ce fichier restent alignés.

Règle de tri : une donnée est « collectée » si elle quitte l'appareil vers nous ou vers un tiers qui la garde au-delà de la requête. Ce qui va au serveur de l'utilisateur, qu'il administre, n'est pas collecté : nous n'y avons pas accès.

## Données déclarées

| Donnée | Apple (App Privacy / xcprivacy) | Play (Sécurité des données) | Finalité | Liée à l'identité | Facultative |
|---|---|---|---|---|---|
| Adresse e-mail (compte Noyau Connect) | Contact Info > Email Address (`EmailAddress`) | Infos personnelles > Adresse e-mail | Fonctionnement de l'app | Oui | Oui (sans Noyau Connect, aucune) |
| Abonnement : produit, transaction, échéance | Purchases > Purchase History (`PurchaseHistory`) | Achats in-app > Historique des achats | Fonctionnement de l'app | Oui | Oui |
| Jeton de notification (APNs, Firebase Cloud Messaging) | Identifiers > Device ID (`DeviceID`) | Identifiants de l'appareil | Fonctionnement de l'app (notifications) | Oui | Oui (notifications refusables) |
| Position approximative (widget météo, arrondie à ~1 km, transmise par le serveur de l'utilisateur à Open-Meteo) | Location > Coarse Location (`CoarseLocation`) | Position > Position approximative (iOS seulement, voir plus bas) | Fonctionnement de l'app (météo) | Non | Oui (widget désactivé par défaut) |

Aucun suivi (`NSPrivacyTracking` false), aucune publicité, aucun identifiant publicitaire. Aucune donnée vendue ni partagée au sens de Play : Apple, Google et Open-Meteo agissent comme prestataires.

## Données non collectées (à ne pas cocher)

| Donnée | Pourquoi |
|---|---|
| Contenus, conversations, fichiers | Vont au serveur de l'utilisateur. Avec Noyau Connect, ils transitent chiffrés par le relais sans être stockés. |
| Audio (dictée, conversation vocale) | Va au serveur de l'utilisateur. |
| Reconnaissance vocale (dictée de la palette, iPhone) | Service système d'Apple (`NSSpeechRecognitionUsageDescription`) ; le texte va au serveur de l'utilisateur. Rien ne nous parvient. |
| Position pour les alertes en arrière-plan (iPhone) | Reste sur l'appareil. |
| Biométrie | Vérifiée par le système ; l'app ne reçoit qu'un oui ou un non. |
| Caméra (QR code) | Décodée sur l'appareil. |

## Précisions par plateforme

- **Firebase Cloud Messaging (Android)** : seulement si `google-services.json` est fourni au build. FCM reçoit le jeton d'appareil et le contenu de la notification pour la livrer. Avec l'option « Notifications sans contenu » (Réglages > Notifications, désactivée par défaut), la notification ne porte qu'un message générique, pour FCM, APNs et le relais. Le contenu affiché n'est ni stocké ni exploité par Apple ou Google : pas de type « contenu » à déclarer (Apple : données transitant pour livraison ; Play : « transfert éphémère »).
- **Position sur Android** : le manifeste ne demande pas `ACCESS_COARSE_LOCATION`. Le widget météo n'y lit donc pas la position, et la ligne « Position » ne s'applique qu'à iOS. Si la permission est ajoutée, cocher « Position approximative » dans Play.
- **API à raison déclarée (xcprivacy)** : UserDefaults `CA92.1`, horodatage de fichier `C617.1`.

## Play Console > Sécurité des données, autres questions

| Question | Réponse |
|---|---|
| Données chiffrées en transit | Oui (HTTPS vers le serveur de l'utilisateur et vers le relais) |
| Suppression des données | Oui, dans l'app : profil Noyau dans Réglages › Mon compte (mot de passe redemandé ; le propriétaire du serveur désinstalle Noyau) ; compte Noyau Connect dans Trouver mon instance (`DELETE /v1/account`, confirmation) et sur la page compte du relais |
| Export des données | Oui, dans l'app : Réglages › Mon compte › Exporter mes données (`GET /api/auth/account/export`) ; Noyau Connect : Trouver mon instance › Exporter mes données (`GET /v1/account/export`). JSON sans mot de passe ni jeton |
| Publicité / identifiant publicitaire | Non |

Play : déclaration envoyée par l'API (`POST applications/com.getnoyau.app/dataSafety`) depuis `play-data-safety.csv` (modèle Play rempli ; compte créé par e-mail et code, URL de suppression https://relay.getnoyau.com/).
