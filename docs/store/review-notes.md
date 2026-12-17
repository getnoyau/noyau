# Notes pour le relecteur (App Review, Play)

À coller dans App Store Connect > App Review Information > Notes, et dans Play Console > Accès aux applications.

```text
Noyau is the companion app for Noyau, an open source workspace that people install on their own computer or server (https://getnoyau.com). The app connects to the user's own server. The only service we operate is the optional Noyau Connect (see below); everything else stays on the user's machine.

DEMO SERVER QR CODE (attached image "noyau-review-qr.png")
The QR code is the pairing code a Noyau server shows on the computer (Administration > Remote access). The attached one opens our demo server, https://review.getnoyau.com, which runs all the time for App Review. No computer, approval or local network is needed.
1. Launch the app. The first screen is "Connect your Noyau server".
2. Tap "Scan the QR code", allow the camera, and point it at the attached image (on another screen or printed).
3. The app shows "Noyau is reachable" with review.getnoyau.com. Tap "Connect to Noyau".
4. Sign in with the demo account: <REVIEWER_EMAIL> / <REVIEWER_PASSWORD> (also in the Sign-In Information fields).
5. You are on Home with the sample projects Atlas and Orbit. Open the agent "One-tap checkout" to read a full thread, then Tasks, Notes and Settings. Agents on this demo server are simulated and do not run an AI model: anything you type gets a short fixed answer. On a user's own computer the same thread drives Claude Code, Codex or Gemini.
6. Settings > My account > Delete my account deletes the demo account for real (password asked again). It is recreated automatically within 10 minutes for later reviews.

HOW TO REVIEW WITHOUT A SERVER
1. Launch the app. The first screen is "Connect your Noyau server".
2. Tap "Try the demo" (below the QR and address options). No sign-in is needed.
3. A short guided tour (7 steps) starts; close it with "×" at any time. The full app runs on sample data stored on the device: Home, agent threads (open "One-tap checkout"), Projects, Tasks, Notes, Settings. A "Demo" strip above the bottom bar shows the mode.
4. Tap "Exit demo" in that strip to return to the first screen. Nothing is sent over the network in demo mode.

CONNECTING A REAL SERVER (optional)
On the same Wi-Fi the app lists the computers running Noyau (Bonjour, local network permission) and pairs once the user approves it on the computer (the same code shows on both screens). The QR code is shown by Noyau on the computer (Administration > Remote access). The address field accepts an HTTPS address of the user's server. For review, use the demo server QR code above or the built-in demo.

VPN CLARIFICATION (APP REVIEW 2.1 / GOOGLE PLAY APP ACCESS)
Noyau does not offer VPN functionality. It makes normal HTTPS requests to the user's Noyau server and cannot create, configure, or manage a system VPN or inspect other apps' network traffic. The previous iOS build had a shortcut to the separate WireGuard app's App Store listing; the new store build removes that shortcut and the associated setup option. If someone independently configures a VPN in the operating system, the OS may use that route for ordinary connections.
- Information collected using a VPN: none.
- Purposes or planned uses of VPN-collected data: none.
- Third-party sharing or storage of VPN-collected data: none.

PERMISSIONS
- Camera: scanning the server QR code (decoded on the device), photos the user chooses to attach.
- Microphone: only when the user starts dictation or a voice conversation.
- Face ID: optional unlock of the sign-in stored in the keychain.
- Local network: reaching the user's server at home.
- Location (when in use): not requested by the App Store build; used only by self-built versions to keep alerts alive.

ACCOUNTS
Accounts live on the user's own Noyau server, not with us. A member invited to a server deletes their own account in the app: Settings > My account > Delete my account (password asked again; all their sessions are closed and the account is removed from that server). The main account belongs to the server owner, who erases everything by uninstalling Noyau on the computer. In demo mode you can try the flow: it deletes nothing and returns to the first screen.
There is no third-party sign-in (no Google, Facebook...), so Sign in with Apple is not required. No ads, no tracking.

NOYAU CONNECT SUBSCRIPTION (in-app purchase)
Noyau Connect is an optional paid service: a secure address to reach one's own computer from anywhere, with notifications. Traffic between the app and the computer is end-to-end encrypted. Users can also connect directly to their own reachable HTTPS server for free. To review it:
1. On the first screen, tap "Find my instance with Noyau Connect".
2. Enter the review account email: <REVIEW_EMAIL>, tap continue, then enter the code <REVIEW_CODE>. This account's code is fixed; no email is needed.
3. The screen shows "Subscription inactive" with the Monthly and Yearly auto-renewable subscriptions (Apple / Google Play billing), "Restore purchases", Terms of Use and Privacy Policy links.
4. After a sandbox purchase the screen shows "Subscription active" and "Manage subscription" (opens the store's subscription settings).
The review account has no paired computer, so the list of machines stays empty: pairing needs Noyau installed on a computer. "Delete my Noyau Connect account" asks for confirmation in the app; deletion is immediate.
The same subscription can also be bought on https://getnoyau.com for desktop users; the app never shows that option, links to it or mentions its price.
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

