# Accès depuis l'extérieur

Noyau fonctionne avec ou sans VPN. Le mode se choisit dans l'assistant d'installation (étape « Accès à distance ») ou dans **Réglages > Accès depuis l'extérieur** (administrateurs). Les commandes affichées y sont prêtes à copier, avec ton domaine.

| Mode | Valeur `exposure` | Joignable par | Port ouvert | HTTPS | `behind-proxy` |
| --- | --- | --- | --- | --- | --- |
| Réseau local uniquement | `local` | Wi-Fi de la maison | aucun | certificat local Noyau | non |
| VPN (Tailscale, WireGuard) | `vpn` | tes appareils sur le VPN | aucun (Tailscale) / UDP 51820 (WireGuard) | `tailscale serve` ou certificat local | non |
| Tunnel (Cloudflare) | `tunnel` | Internet | aucun | Cloudflare | oui |
| Reverse proxy (Caddy, Nginx) | `proxy` | Internet | 80, 443 | Let's Encrypt via le proxy | oui |
| HTTPS intégré | `direct` | Internet | 443 → `https-port` | Let's Encrypt chargé par Noyau | non |

En ligne de commande :

```bash
noyau config set exposure tunnel             # local | vpn | tunnel | proxy | direct
noyau config set public-url https://noyau.example.com
noyau service restart                        # le mode s'applique au redémarrage
noyau expose                                 # mode, URL, adresse du téléphone, commande à lancer
noyau expose check                           # vérification réelle depuis l'URL publique
```

`exposure` règle aussi `behind-proxy` (oui pour `tunnel` et `proxy`). Variables équivalentes : `NOYAU_EXPOSURE`, `NOYAU_PUBLIC_URL`, `NOYAU_TLS_CERT_FILE`, `NOYAU_TLS_KEY_FILE`.

## 1. Réseau local uniquement

Par défaut. Noyau sert le HTTPS avec sa propre autorité locale ; chaque appareil installe une fois `/noyau-ca.cer` (ou accepte l'avertissement du navigateur). Rien n'est joignable hors de la maison.

### Adresse simple : https://noyau.local

```bash
noyau easy-address enable      # dit ce qui va changer, demande une confirmation et un mot de passe au plus
noyau easy-address status      # active, en partie active (avec la raison) ou coupée
noyau easy-address disable     # remet l'ordinateur comme avant
```

- La même chose depuis Administration > Accès à distance, sur l'ordinateur qui fait tourner Noyau : un administrateur confirme son identité, puis l'ordinateur demande son mot de passe dans sa propre fenêtre. Depuis un autre appareil, ou sans session de bureau, la page donne la commande.
- Téléphones et autres ordinateurs : Réglages > Connecter un téléphone donne le certificat, son empreinte et les étapes. Noyau doit écouter sur le réseau.
- Essayée sur macOS 15 et 26 et sur Ubuntu 24.04. Fedora, Arch et openSUSE n'ont jamais été essayés.
- Pas encore disponible sur Windows : ni la page, ni l'installeur, ni la commande ne la proposent. Le code est là, coupé par `IS_WINDOWS_OFFERED` dans `apps/server/easy-address/windows.js`.
- Sur macOS, réponds « Autoriser » quand Chrome ou Firefox demande l'accès au réseau local, sinon la page ne répond pas.
- Les navigateurs de l'ordinateur font confiance à une autorité propre à cette installation, valable pour ce seul nom ([ADR 0012](adr/0012-easy-address-one-name-authority.md)). Redémarre-les une fois.
- L'adresse avec un port continue de marcher. Si le port 443 est déjà pris, rien n'est changé.
- Un deuxième Noyau sur le même réseau prend `noyau-2.local`.
- C'est une nouvelle adresse pour le navigateur : il faut s'y connecter de nouveau.

## 2. VPN

**Tailscale** (le plus simple, aucun port ouvert) :

```bash
sudo tailscale up
# Vrai certificat, rien à installer sur le téléphone : console Tailscale > DNS > HTTPS Certificates, puis
sudo tailscale serve --bg https+insecure://127.0.0.1:4243
```

- Noyau détecte l'adresse du tailnet (`100.x`) et l'URL `https://<machine>.<tailnet>.ts.net` servie par `tailscale serve` ; le QR code du téléphone l'utilise en priorité.
- `https+insecure` : Tailscale relaie en TLS vers le port HTTPS de Noyau, ce qui garde cookies `Secure` et WebSocket `wss`.
- Sans `tailscale serve` : `https://100.x.y.z:4243` avec le certificat local.
- Arrêter : `sudo tailscale serve --https=443 off`.

**WireGuard** (recommandé pour un maximum de sécurité sans tiers) : aucun port HTTP/HTTPS n'est exposé sur Internet — seul un port UDP silencieux (`51820`) est ouvert, invisible aux scanners tant qu'un appareil ne présente pas sa clé privée.

Trois façons simples de monter un serveur WireGuard chez toi :

1. **Directement sur ta box / ton routeur (le plus simple, aucune machine en plus)** :
   - **Freebox** : *Freebox OS > Paramètres > Mode avancé > Serveur VPN > WireGuard* → activer le serveur, créer un profil par appareil, puis scanner le QR code depuis l'app WireGuard (iOS, Android, macOS, Windows).
   - **FRITZ!Box, UniFi, GL.iNet, OpenWrt, NAS Synology** : activer le serveur WireGuard intégré, générer un profil par appareil et scanner le QR code.
2. **Sur un Raspberry Pi ou ton serveur Linux (si ta box ne propose pas WireGuard)** :
   - **PiVPN** : `curl -L https://install.pivpn.io | bash` (choisir WireGuard), puis `pivpn add` et `pivpn -qr` pour afficher le QR code du téléphone.
   - **wg-easy (Docker)** : interface web dédiée pour créer/révoquer les appareils et afficher leurs QR codes.
   - Sur la box, redirige **uniquement le port UDP `51820`** vers le Raspberry Pi ou le serveur (et utilise un DynDNS — celui de la box ou DuckDNS — si ton IP publique change).
3. **Sans rien ouvrir du tout** : passe par **Tailscale** ci-dessus (basé sur WireGuard, zéro port ouvert).

Bonnes pratiques WireGuard avec Noyau :

- **Une clé par appareil** : crée un profil distinct pour le téléphone, la tablette et l'ordinateur (tu peux révoquer un appareil perdu en un clic sans couper les autres).
- **Split-tunnel (`AllowedIPs`)** : limite `AllowedIPs` à ton réseau local (ex. `192.168.1.0/24`) pour ne router que Noyau dans le VPN sans ralentir ta 4G/5G.
- **MTU `1280`** : si l'interface charge puis se fige sur MacBook ou en 4G/5G, ajoute `MTU = 1280` dans la section `[Interface]` du profil client.
- **Connexion à la demande** : dans l'app WireGuard iOS/Android, active *À la demande* hors de ton Wi-Fi domestique pour retrouver Noyau automatiquement en déplacement.
- Noyau détecte les interfaces `wg*` et propose leur adresse ; règle ensuite `noyau config set exposure vpn` (ne jamais exposer le port HTTP `4242` sur Internet).

## 3. Tunnel sans ouvrir de port (Cloudflare Tunnel)

Essai immédiat, sans compte (adresse `trycloudflare.com` aléatoire, change à chaque lancement) :

```bash
cloudflared tunnel --url http://127.0.0.1:4242
```

Adresse fixe sur ton domaine (compte Cloudflare gratuit) :

```bash
cloudflared tunnel login
cloudflared tunnel create noyau
cloudflared tunnel route dns noyau noyau.example.com
cloudflared tunnel run --url http://127.0.0.1:4242 noyau
sudo cloudflared service install   # pour qu'il tourne en permanence
```

Puis `exposure=tunnel` et `public-url=https://noyau.example.com`. Conseillé : **Cloudflare Access** devant le sous-domaine (Zero Trust > Access > Applications), connexion par e-mail avant même d'atteindre Noyau.

## 4. Exposition directe

Le domaine pointe (enregistrement A/AAAA) vers cette machine.

**Reverse proxy** — Caddy obtient et renouvelle seul le certificat Let's Encrypt :

```caddy
noyau.example.com {
    reverse_proxy 127.0.0.1:4242
}
```

Nginx (WebSocket des terminaux comprise), certificat avec `sudo certbot --nginx -d noyau.example.com` :

```nginx
server {
    listen 443 ssl http2;
    server_name noyau.example.com;
    ssl_certificate     /etc/letsencrypt/live/noyau.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/noyau.example.com/privkey.pem;
    client_max_body_size 200m;
    location / {
        proxy_pass http://127.0.0.1:4242;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Host $host;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 1d;
    }
}
```

- Noyau écoute alors sur `127.0.0.1` : seul le proxy l'atteint.
- Proxy sur une autre machine ou dans Docker : ajoute son adresse à `trust-proxy` (`docker-compose.yml` met `loopback, uniquelocal`). Sinon Noyau ignore `X-Forwarded-*`.
- Détails : [install.md, Derrière un reverse proxy](install.md#derrière-un-reverse-proxy).

**HTTPS intégré** — sans proxy, Noyau charge le certificat Let's Encrypt lui-même :

```bash
sudo certbot certonly --standalone -d noyau.example.com      # port 80 ouvert le temps de la demande
sudo install -D -m 600 -o "$USER" /etc/letsencrypt/live/noyau.example.com/fullchain.pem ~/.noyau/data/certs/fullchain.pem
sudo install -D -m 600 -o "$USER" /etc/letsencrypt/live/noyau.example.com/privkey.pem ~/.noyau/data/certs/privkey.pem
noyau config set exposure direct
noyau config set tls-cert ~/.noyau/data/certs/fullchain.pem
noyau config set tls-key ~/.noyau/data/certs/privkey.pem
noyau config set public-url https://noyau.example.com
```

Redirige le port 443 de la box vers `https-port` (4243). Au renouvellement, refais les copies (`certbot renew --deploy-hook`) puis redémarre Noyau.

## Vérification réelle

« Vérifier l'accès » (Réglages) et `noyau expose check [url]` appellent l'URL publique comme le ferait le téléphone, puis contrôlent :

| Point | Ce qui est vérifié |
| --- | --- |
| Accès | L'URL répond et mène bien à **cette** instance (identifiant `data/instance-id`), pas à un autre service. Une redirection HTTP → HTTPS est suivie et signalée. |
| Certificat | Reconnu par les appareils (Let's Encrypt, Cloudflare, Tailscale), ou autorité locale Noyau (à installer), expiration proche (dernier tiers de la durée de vie, au plus 14 jours). |
| Cookies | Le cookie de test `Secure; HttpOnly; SameSite` revient intact (proxy qui filtre `Set-Cookie`). |
| En-têtes proxy | Modes `tunnel`/`proxy` : `X-Forwarded-Proto`, `-For`, `-Host` reçus d'un proxy de confiance ; Noyau voit l'adresse réelle du visiteur. |
| WebSocket | `wss` établi jusqu'à Noyau (terminaux, flux en direct) : `Upgrade`/`Connection` transmis. |

Code de sortie 0 si tout est opérationnel, 1 sinon. La vérification porte sur le serveur en cours : redémarre d'abord Noyau après un changement de mode.

Sonde publique utilisée : `GET /api/exposure/probe` et WebSocket `/ws/exposure-probe`. Depuis Internet, elle ne donne l'identité de l'instance qu'à une personne connectée ou à `noyau expose check`, qui envoie une preuve valable 2 minutes.

## Sécurité quand Noyau est exposé sans VPN

Les agents ont accès aux fichiers et au terminal de la machine. En modes `tunnel`, `proxy` et `direct`, la page affiche un bilan :

- **Inscriptions** : fermées ou sur validation (Réglages > Administration). Ouvertes = danger.
- **Liste des comptes** sur l'écran de connexion : à masquer.
- **Passkey** pour chaque administrateur (Face ID, empreinte, clé de sécurité) : remplace le mot de passe et résiste au hameçonnage. Noyau n'a pas de code TOTP.
- **Approbation des nouveaux appareils** venus d'Internet, active par défaut : voir [device-approval.md](device-approval.md).
- **URL publique en HTTPS** obligatoire.
- **Limitation des tentatives de connexion** (déjà en place) : 20 échecs par adresse et 5 par identifiant toutes les 15 minutes, comptés sur l'adresse réelle du visiteur transmise par un proxy de confiance (et non plus sur l'adresse du proxy, ce qui bloquait tout le monde à la fois).
- Tunnel : Cloudflare Access conseillé. Direct : garde Noyau à jour (`noyau update`).

## Téléphone et application

Le QR code (assistant, Réglages, `noyau qr`) prend la bonne adresse selon le mode :

1. `public-url` si elle est définie (tunnel, proxy, direct, ou VPN avec nom) ;
2. en mode VPN : l'URL `tailscale serve`, sinon l'adresse VPN `https://100.x.y.z:4243` ;
3. sinon l'adresse du réseau local sur le port HTTPS.

L'application Android / iPhone s'appaire avec cette adresse (écran « Serveur ») : elle exige `https://` et une origine sans chemin, ce que la page signale si l'URL ne convient pas. En VPN, active le VPN sur le téléphone avant de scanner ; avec le certificat local, installe `/noyau-ca.cer` sur le téléphone, depuis la maison ou le VPN : ce fichier n'est pas donné aux visiteurs venus d'Internet.

## Preuve

- `test/exposure.test.js` : modes, commandes, bilan de sécurité, vérification en HTTP, en HTTPS avec autorité locale (PEM et DER), derrière un mini reverse proxy correct et cassé, redirection, adresse injoignable, routes et CLI.
- `test/exposure-e2e/run.sh` : Caddy (HTTPS) devant l'image Docker de Noyau en mode `proxy` ; `noyau expose check` doit tout valider, et un second Caddy qui écrase `X-Forwarded-Proto` doit être détecté.
