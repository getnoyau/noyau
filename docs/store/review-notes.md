# Notes pour le relecteur (App Review, Play)

À coller dans App Store Connect > App Review Information > Notes, et dans Play Console > Accès aux applications. Le champ Notes d'App Store Connect est limité à 4 000 caractères (contrôlé par `test/store-readiness.test.js`).

```text
Noyau is the companion app for Noyau, an open source workspace people install on their own computer or server (https://getnoyau.com). The app connects to the user's own server. The only service we operate is the optional Noyau Connect (below).

DEMO SERVER QR CODE (attached image noyau-review-qr.png)
The QR code is the pairing code a Noyau server shows on the computer (Administration > Remote access). The attached one opens our demo server https://review.getnoyau.com, online at all times for App Review. No computer, approval or local network is needed.
1. Launch the app. The first screen is "Connect your Noyau server".
2. Tap "Scan the QR code", allow the camera and point it at the attached image.
3. The app shows "Noyau is reachable" and review.getnoyau.com. Tap "Connect to Noyau".
4. Sign in: <REVIEWER_EMAIL> / <REVIEWER_PASSWORD>
5. Home shows the sample projects Atlas and Orbit. Open the agent "One-tap checkout" for a full thread, then Tasks, Notes and Settings. Agents on this demo server are simulated and run no AI model: anything you type gets a short fixed answer. On a user's computer the same thread drives Claude Code, Codex or Gemini.
6. Settings > My account > Delete my account really deletes this demo account (password asked again). It is recreated automatically within 10 minutes.

DEMO WITHOUT A SERVER
On the first screen, tap "Try the demo": no sign-in. A 7-step tour starts (close it with "×"). The app runs on sample data stored on the device; "Exit demo" in the strip above the bottom bar returns to the first screen. Nothing is sent over the network.

VPN (2.1)
Noyau offers no VPN. It makes normal HTTPS requests to the user's server and cannot create, configure or manage a VPN or see other apps' traffic. The WireGuard shortcut of an earlier build is removed. Information collected using a VPN: none. Purposes: none. Third-party sharing: none.

PERMISSIONS
Camera: scanning the server QR code (decoded on the device) and photos the user attaches. Microphone: only for dictation or voice. Face ID: optional unlock of the saved sign-in. Local network: reaching the user's server at home.

ACCOUNTS
Accounts live on the user's own server, not with us. A member deletes their account in Settings > My account > Delete my account. The main account belongs to the server owner, who erases everything by uninstalling Noyau. No third-party sign-in, so Sign in with Apple is not required. No ads, no tracking.

NOYAU CONNECT SUBSCRIPTION (in-app purchase)
Optional paid service: a secure address to reach one's own computer from anywhere, with notifications; traffic is end-to-end encrypted. Connecting directly to one's own HTTPS server stays free.
1. On the first screen, tap "Find my instance with Noyau Connect".
2. Email <REVIEW_EMAIL>, continue, then code <REVIEW_CODE> (fixed code, no email sent).
3. You see "Subscription inactive", the Monthly and Yearly auto-renewable subscriptions, "Restore purchases", Terms of Use and Privacy Policy.
4. After a sandbox purchase: "Subscription active" and "Manage subscription".
This account has no paired computer, so its machine list is empty. "Delete my Noyau Connect account" asks for confirmation in the app; deletion is immediate. The subscription can also be bought on getnoyau.com for desktop users; the app never shows, links to or prices that option.
```

## Serveur de démo (QR, App Review 2.1(a))

- QR : `noyau-review-qr.png` (Fichiers partagés), contenu `https://review.getnoyau.com`, généré comme l'écran Accès distant (niveau M). À joindre dans App Review Information > Attachment et dans la réponse à Apple.
- `<REVIEWER_EMAIL>` et `<REVIEWER_PASSWORD>` : `cv-secret get NOYAU_REVIEW_SERVER_LOGIN` (« e-mail mot de passe »), à coller dans les notes et dans Sign-In Information, jamais dans le dépôt.
- Instance, contrôle et remise à zéro : `infra/review-instance/README.md`.

## Points de règlement couverts

| Règle | Réponse |
|---|---|
| 2.1 / 4.2 (app testable, fonction minimale) | Démo complète sans serveur ni compte, premier écran ; serveur de démo par QR code (2.1(a)) |
| 2.5.4 (modes d'arrière-plan) | `location` retiré en build store, code Swift gardé par `backgroundLocationDeclared` |
| 5.1.1 (permissions) | Textes d'usage précis FR/EN, caméra et micro à la demande |
| 5.1.1(v) (suppression de compte) et 4.8 | Réglages > Mon compte > Supprimer mon compte (`DELETE /api/auth/account`, mot de passe redemandé) ; compte principal = propriétaire du serveur ; aucune connexion tierce, donc pas de Sign in with Apple |
| 3.1 (paiements) | Seul achat : abonnement Noyau Connect intégré (voir plus bas) ; téléchargements APK/IPA masqués en build store |
| Export (chiffrement) | `ITSAppUsesNonExemptEncryption` = false : HTTPS et trousseau du système seulement |
| Play, permissions restreintes | `REQUEST_INSTALL_PACKAGES`, `SCHEDULE_EXACT_ALARM` retirés du build release |

## Noyau Connect dans l'app (abonnement intégré)

`<REVIEW_EMAIL>` et `<REVIEW_CODE>` : valeur de `cv-secret get NOYAU_REVIEW_LOGIN` (« e-mail code »), à coller uniquement dans App Store Connect et Play Console, jamais dans le dépôt. Relais : secret `REVIEW_LOGIN`, code fixe jamais envoyé par e-mail.

| Règle | Réponse |
|---|---|
| 3.1.1 / 3.1.2 | Abonnements à renouvellement automatique par achat intégré (StoreKit, Play Billing), « Restaurer les achats », liens Conditions et Confidentialité sur l'écran d'abonnement |
| 3.1.3 | L'app ne mentionne ni ne lie l'achat par carte sur getnoyau.com |
| 5.1.1(v) | « Supprimer mon compte Noyau Connect » dans l'app, suppression complète côté relais |
| 4.8 (connexion tierce) | Code e-mail seulement : Sign in with Apple non requis |
| 2.1 (compte de démo) | Compte de relecture à code fixe (ci-dessus) |

