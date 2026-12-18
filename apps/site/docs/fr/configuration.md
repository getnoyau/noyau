# Configuration

Noyau fonctionne sans aucune configuration. La plupart des réglages se modifient dans l'interface ; le reste passe par la commande `noyau config` ou par des variables d'environnement.

## Où se trouvent les réglages

| Réglage | Où le modifier |
|---|---|
| Ports, adresse d'écoute, mode proxy, accès à distance | Administration > Accès depuis l'extérieur, ou `noyau config` |
| Langue, apparence, notifications, moteurs, modules | Réglages, dans l'application |
| Réglages de projet versionnés avec le code | [`noyau.json`](noyau-json.md) à la racine du projet |
| Tout le reste | Variables d'environnement, voir plus bas |

Les réglages réseau sont enregistrés dans `server.json`, dans le dossier de données. Ordre de priorité : variable d'environnement, puis `server.json`, puis valeur par défaut. Les changements de réglages réseau s'appliquent au prochain redémarrage.

## La commande `noyau config`

```bash
noyau config                     # liste chaque réglage et l'origine de sa valeur
noyau config get port
noyau config set port 8080       # vérifie que le port est libre, en propose un autre sinon, relance le service
noyau config unset port          # revient à la valeur par défaut
```

| Clé | Défaut | Rôle |
|---|---|---|
| `port` | `4242` | Port principal, HTTP et HTTPS sur le même port |
| `https-port` | `4243` | Port HTTPS dédié (téléphone, VPN) |
| `host` | `0.0.0.0` | Adresse d'écoute. `127.0.0.1` limite Noyau à cette machine |
| `behind-proxy` | `false` | Noyau tourne derrière un reverse proxy qui fournit le HTTPS |
| `public-url` | vide | Adresse publique, utilisée par exemple par le QR code du téléphone |
| `trust-proxy` | `loopback` | Proxys dont les en-têtes `X-Forwarded-*` sont acceptés |
| `exposure` | `local` | Mode d'accès à distance : `local`, `vpn`, `tunnel`, `proxy` ou `direct` |
| `tls-cert`, `tls-key` | vide | Vos propres fichiers de certificat et de clé |

L'installeur accepte les mêmes réglages en options : `--port`, `--https-port`, `--host`, `--behind-proxy`, `--public-url`, ou `--advanced` pour qu'ils vous soient demandés pendant l'installation.

## Variables d'environnement

Une variable d'environnement l'emporte toujours sur `server.json`. Définissez-les dans l'environnement du service, dans votre shell avant `noyau start`, ou dans un fichier `.env` à côté de `docker-compose.yml` avec Docker.

### Réseau

| Variable | Rôle |
|---|---|
| `NOYAU_PORT` ou `PORT` | Port principal (`4242` par défaut) |
| `NOYAU_HTTPS_PORT` | Port HTTPS dédié (`4243` par défaut) |
| `NOYAU_HOST` ou `HOST` | Adresse d'écoute |
| `NOYAU_BEHIND_PROXY` | Mode reverse proxy |
| `NOYAU_PUBLIC_URL` | Adresse publique |
| `NOYAU_TRUST_PROXY` | Proxys de confiance |
| `NOYAU_EXPOSURE` | Mode d'accès à distance |
| `NOYAU_TLS_CERT_FILE`, `NOYAU_TLS_KEY_FILE` | Votre certificat et votre clé (également acceptés : `NOYAU_TLS_CERT`, `NOYAU_TLS_KEY`) |

### Données et comportement

| Variable | Rôle |
|---|---|
| `NOYAU_DATA_DIR` | Dossier de données. L'installeur utilise `~/.noyau/data` ; un serveur lancé depuis un clone utilise `.data/` |
| `NOYAU_WORKSPACE_ROOT` | Dossier qui contient vos projets (`~/projects` par défaut) |
| `NOYAU_POWER` | `off` désactive la veille, `on` la garde sur une instance de test. Un Noyau avec `NODE_ENV=test` ou un dossier de données dans le dossier temporaire est une instance de test : pas de veille, et il s'arrête quand le processus qui l'a lancé se termine |
| `NOYAU_POWER_KEEP_AWAKE` | Conteneurs Docker que la veille ne met jamais en pause, par nom, séparés par des virgules. Un conteneur portant le label `noyau.keep-awake=true` n'est jamais mis en pause non plus |
| `NOYAU_TOKEN` | Jeton d'accès exigé par l'API et l'application web |
| `NOYAU_ENABLED_MODULES`, `NOYAU_DISABLED_MODULES` | Plugins facultatifs à activer ou désactiver, séparés par des virgules |
| `NOYAU_PUSH_SUBJECT` | Contact (`mailto:` ou adresse web) envoyé avec les notifications push |
| `NOYAU_LLM_PROXY_URL` | Point d'accès facultatif compatible OpenAI (un modèle local convient) pour de petites aides : détection des questions, résumés, clôture automatique des tâches |
| `NOYAU_SANDBOX` | `0` coupe le bac à sable des comptes non administrateurs, `1` refuse de démarrer sans lui (par défaut : automatique, avec un avertissement s'il manque) |
| `NOYAU_AUTO_ENGINE_UPDATE` | `0` coupe les mises à jour automatiques des moteurs |

### Installeur

| Variable | Rôle |
|---|---|
| `NOYAU_HOME` | Préfixe d'installation (`~/.noyau` par défaut), comme `--prefix` |
| `NOYAU_REPO` | Dépôt Git à installer, comme `--repo` |
| `NOYAU_REF` | Branche à installer, comme `--ref` |

## Docker

`docker-compose.yml` lit ces variables dans l'environnement ou dans un fichier `.env` placé à côté :

| Variable | Rôle |
|---|---|
| `NOYAU_BIND` | Adresse de l'hôte sur laquelle les ports sont publiés (`0.0.0.0` par défaut) |
| `NOYAU_PORT`, `NOYAU_HTTPS_PORT` | Ports de l'hôte (`4242` et `4243` par défaut) |
| `NOYAU_BEHIND_PROXY`, `NOYAU_PUBLIC_URL` | Mode reverse proxy et adresse publique |
| `NOYAU_TRUST_PROXY` | `loopback, uniquelocal` par défaut, car le proxy arrive par le réseau Docker |

```bash
NOYAU_PORT=8080 NOYAU_HTTPS_PORT=8443 docker compose up -d
NOYAU_BIND=127.0.0.1 NOYAU_BEHIND_PROXY=true NOYAU_PUBLIC_URL=https://noyau.example.com docker compose up -d
```

L'image définit `NOYAU_DATA_DIR=/data` et `NOYAU_WORKSPACE_ROOT=/workspace`. Compose monte `./workspace` sur `/workspace` pour les projets.

## Derrière un reverse proxy

Le proxy (Caddy, Nginx, Traefik) fournit le HTTPS et le nom de domaine. En mode proxy, Noyau sert du HTTP simple, écoute sur `127.0.0.1` par défaut et ne lit `X-Forwarded-Proto`, `X-Forwarded-For` et `X-Forwarded-Host` que depuis les proxys de confiance.

```bash
noyau config set behind-proxy true
noyau config set public-url https://noyau.example.com
```

Une configuration Caddy minimale :

```caddy
noyau.example.com {
    reverse_proxy 127.0.0.1:4242
}
```

Avec Nginx, transmettez les WebSockets : les terminaux des agents en ont besoin. N'activez pas le mode proxy si Noyau reste aussi joignable directement, sinon un client pourrait envoyer ses propres en-têtes `X-Forwarded-*`. Les exemples complets sont dans [Installation](install.md) et [Accès à distance](remote-access.md).

## Vérifier le résultat

```bash
noyau config
noyau status
noyau doctor
noyau expose check
```

## Pages liées

- [Accès à distance](remote-access.md)
- [Sauvegardes](backups.md)
- [Sécurité multi-utilisateurs](securite-multi-utilisateurs.md)
