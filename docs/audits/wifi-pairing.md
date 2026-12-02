# Connexion d'un téléphone par le Wi-Fi

But : relier l'application à Noyau sans QR code ni adresse, sur le même Wi-Fi, avec une comparaison de code à 6 chiffres. Les parcours relais et VPN ne changent pas.

## Découverte

- Le serveur annonce `_noyau._tcp` en mDNS (`server/wifi-discovery.js`, bibliothèque `multicast-dns`, pur JS).
- Pourquoi pas Avahi : pas de démon ni de D-Bus à exiger, et le même code fonctionne sur Linux, macOS et Windows. Sans multicast, une seule ligne de journal est écrite, sans plantage et sans répétition.
- L'annonce n'a lieu que si le serveur écoute sur le réseau local et que l'option admin « Visible sur le Wi-Fi » est active (activée par défaut). Couper l'option arrête l'annonce immédiatement.
- Enregistrement TXT : `v=1`, le nom de la machine, `id` (12 hex, SHA-256 de l'identifiant d'instance) et le port. Il ne contient aucun secret.
- Le téléphone ne retient que les adresses IPv4 privées (10/8, 172.16/12, 192.168/16) ; un nom de serveur annoncé ne peut donc pas l'envoyer ailleurs.
- Côté iOS : NWBrowser, avec NSBonjourServices et NSLocalNetworkUsageDescription. Côté Android : NsdManager.

## Fenêtre par utilisateur

- Chaque compte ouvre sa propre fenêtre depuis Réglages › Mon compte › Connecter un téléphone. Elle dure 2 minutes et est liée à sa session.
- Hors fenêtre, toute demande est refusée (`no-window`) et aucune fenêtre modale ne s'affiche, chez personne. Les demandes ne sont jamais diffusées à tous.
- Plusieurs utilisateurs : une seule fenêtre ouverte à la fois sur le serveur. Un autre compte reçoit `window-busy`.
  - C'est l'option sûre et simple retenue : un téléphone ne peut jamais tomber dans la mauvaise session, et l'utilisateur n'a rien à choisir.
- Le jeton émis appartient au compte qui a ouvert la fenêtre.
- Administrateurs :
  - option « Visible sur le Wi-Fi » ;
  - interrupteur « Connexion d'un téléphone par code », qui coupe l'appairage pour tous ;
  - vue et révocation de tous les appareils.
- Chaque utilisateur voit et révoque ses propres appareils dans « Sessions ».
- Le QR code réseau local (avec l'empreinte de la clé) est affiché au même endroit, pour tous les comptes.

## Protocole v1

Les routes publiques `/api/pairing/start`, `/reveal` et `/poll` répondent uniquement :
- sur le réseau local ;
- en TLS ;
- sans passer par le relais ;
- sans en-tête `Origin` ni `Sec-Fetch-*`, ce qui exclut un navigateur.

Toutes les valeurs ci-dessous sont encadrées par leur longueur avant d'être hachées.

| Étape | Téléphone | Serveur |
|---|---|---|
| 1 `start` | Envoie sa clé éphémère P-256 `phoneKey` et le nom de l'appareil ; mesure `fp`, l'empreinte SPKI du certificat TLS. | Génère `serverKey` et `Ns` (32 octets) et renvoie `C = H(Ns ‖ fp ‖ phoneKey ‖ serverKey)`. |
| 2 `reveal` | Envoie `Np` (32 octets). | Renvoie `Ns`. |
| 3 | Vérifie `C`, puis affiche `code = H(fp ‖ Np ‖ Ns ‖ phoneKey ‖ serverKey) mod 10^6`. | Calcule et affiche le même code dans la fenêtre modale, avec le nom du téléphone et les boutons Autoriser / Refuser. |
| 4 `poll` | Lit la réponse toutes les 1,5 s. | Après « Autoriser », renvoie le jeton chiffré. |

- La clé de l'enveloppe est dérivée par HKDF-SHA-256 depuis ECDH(phoneKey, serverKey), avec le hachage de toute la transcription (id, fp, clés, nonces) comme contexte. Le chiffrement est AES-256-GCM.
- Le jeton remis est une session de connexion normale (`method: wifi-pairing`), longue durée, listée et révocable comme les autres.
- Le téléphone épingle ensuite `fp` pour cette origine (`https://IP:port`).
  - Il ne peut épingler qu'une clé qu'il a mesurée lui-même pendant cette session.
  - L'épinglage s'applique aux requêtes natives (CapacitorHttp), à la WebView et au terminal iOS (NoyauSocket).
- Chemin QR : le QR code réseau local contient `?pin=fp`. Le téléphone fait une poignée de main TLS sans envoyer de requête, compare la clé, puis l'épingle. Aucune « Noyau Local CA » n'est nécessaire.

### Limites et journal

- Une seule demande en attente à la fois. Une demande expire au bout de 2 minutes.
- Débit sur 10 minutes : 5 démarrages par IP et 20 au total.
- Après un refus, l'IP est bloquée 10 minutes.
- La demande reste liée à l'IP qui l'a lancée.
- Une `phoneKey` déjà vue est refusée (`replay`).
- Journal d'audit : `wifi-pairing.window-open/closed`, `request`, `approved`, `denied`, `expired`, `refused` (avec la raison) et `rate-limited`, avec l'IP, l'appareil et le compte.

## Menaces

| Menace | Pourquoi c'est couvert |
|---|---|
| Homme du milieu sur le Wi-Fi | Le code dépend de `fp`, des deux clés ECDH et des deux nonces. Un intermédiaire qui termine le TLS ou remplace une clé obtient deux codes différents, et l'utilisateur refuse. Le jeton n'est lisible qu'avec la clé privée éphémère du téléphone. |
| Faux Noyau annoncé en mDNS | Ce faux serveur ne peut pas afficher le code sur le vrai ordinateur, et aucune fenêtre n'y est ouverte. L'utilisateur ne voit aucun code concordant. L'annonce ne contient aucun secret et ne mène qu'à une IP privée. |
| Recherche du code (grinding) | L'engagement `C` fixe `Ns` avant que le serveur ne voie `Np`, et le téléphone choisit `Np` après `C`. Aucun des deux ne peut viser un code : il reste une chance sur 10^6 par tentative. Les tentatives sont limitées (5 par IP, 20 au total, blocage après refus) et chacune demande un clic humain. |
| Rejeu | Nonces et clés sont éphémères. Une `phoneKey` déjà vue est refusée. La demande est liée à son id (comparé en temps constant) et à l'IP. Les étapes sont à usage unique. |
| Saturation de la fenêtre modale (DoS) | Rien ne s'affiche hors d'une fenêtre ouverte par l'utilisateur. Une seule demande à la fois. Les limites de débit s'appliquent et un refus bloque l'IP. Le pire cas est une gêne pendant 2 minutes. |
| Vol du jeton | Le jeton circule dans une enveloppe AES-GCM liée à la transcription. Sur le téléphone, il est rangé comme un jeton de connexion ordinaire. Il est visible et révocable dans Sessions, par l'utilisateur et par un admin. |
| Requête forgée par une page web | Les routes refusent `Origin` et `Sec-Fetch-*`. Les décisions (`/decide`) exigent une session authentifiée et passent le filtre anti-CSRF habituel : une écriture par cookie doit venir de l'interface elle-même. |

## Risques résiduels

- Le nom de la machine est visible par tous les appareils du Wi-Fi (TXT mDNS). On peut le masquer en coupant « Visible sur le Wi-Fi ».
- Le pin est lié à `https://IP:port`. Si l'IP de l'ordinateur change (DHCP), il faut réappairer. Un nouveau certificat (nouvelle clé) impose aussi de réappairer.
- Un attaquant présent sur le même Wi-Fi peut occuper l'unique demande pendant qu'une fenêtre est ouverte. L'utilisateur voit un code faux et refuse ; c'est un DoS, sans prise de contrôle.
- Android : les WebSockets de la WebView ne passent pas par `onReceivedSslError`. Sans CA installée, le terminal ne s'ouvre pas sur un serveur seulement épinglé ; il n'y a pas de contournement de la confiance. Les requêtes HTTP natives et la WebView sont épinglées. Sur iOS, le terminal passe par NoyauSocket, qui est épinglé.
- Android avant la version 10 (API 29) : la WebView ne fournit pas le certificat. Les chargements directs de la WebView vers un serveur seulement épinglé sont refusés ; les requêtes /api restent épinglées.
- Le pin porte sur la clé du certificat feuille, et non sur une autorité. Un vol de la clé privée du serveur permet l'usurpation jusqu'au réappairage.
- Un utilisateur qui clique « Autoriser » sans comparer le code annule la protection contre l'homme du milieu. La fenêtre modale demande explicitement de comparer.
- iOS 16 et plus renvoie un nom d'appareil générique (« iPhone ») sans autorisation spéciale. La fenêtre modale affiche donc souvent ce nom générique.

## Tests

| Fichier | Contenu |
|---|---|
| `shared/wifi-pairing-protocol.test.js` | Protocole |
| `server/wifi-pairing.test.js` | Fenêtre, limites, rejeu, décisions |
| `server/wifi-discovery.test.js` | Annonce mDNS |
| `server/wifi-pairing.integration.test.js` | Faux téléphone contre le vrai serveur HTTPS |
| `test/wifi-pairing-native.test.js` | Pont natif |
| `e2e/connect-phone.spec.mjs`, `e2e/native-welcome.spec.mjs` | Fenêtre modale et écran du téléphone, à 1280 et 390 px, thèmes noyau et clair |
