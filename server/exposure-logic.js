// SPDX-License-Identifier: AGPL-3.0-only
// Logique pure de l'accès extérieur (modes, URL du téléphone, commandes, bilan de sécurité),
// partagée par le serveur et la démo du navigateur : aucune dépendance Node.
export const EXPOSURE_MODES = ["local", "vpn", "tunnel", "proxy", "direct"];
// Joignables sans VPN depuis Internet : les avertissements de sécurité s'appliquent.
export const EXPOSED_MODES = new Set(["tunnel", "proxy", "direct"]);
// Le tunnel et le reverse proxy terminent le HTTPS devant Noyau.
export const proxiedMode = (mode) => mode === "tunnel" || mode === "proxy";
export const PROBE_PATH = "/api/exposure/probe";
export const PROBE_SOCKET_PATH = "/ws/exposure-probe";
export const PROBE_COOKIE = "noyau_probe";

export function phoneUrl({ config, lan = [], securePort = null, vpn = [], serveUrl = null }) {
  if (config.publicUrl) return config.publicUrl;
  if (config.exposure === "vpn" && serveUrl) return serveUrl;
  const address = (config.exposure === "vpn" ? vpn[0] : null) || lan[0] || "localhost";
  return `https://${address}:${securePort || config.port}`;
}

/** L'app native exige une origine HTTPS sans chemin : null si l'adresse convient. */
export function nativeUrlProblem(url) {
  let parsed;
  try { parsed = new URL(url); } catch { return "Adresse invalide."; }
  if (parsed.protocol !== "https:") return "L'application exige une adresse en https://.";
  if (parsed.pathname !== "/" && parsed.pathname !== "") return "L'application exige une adresse sans chemin (Noyau à la racine du domaine).";
  return null;
}

export function exposureCommands({ config, domain = "" }) {
  const name = domain || (config.publicUrl ? new URL(config.publicUrl).host : "noyau.example.com");
  const port = config.port;
  return {
    tailscaleUp: "sudo tailscale up",
    // https+insecure : Tailscale relaie en TLS vers le certificat local de Noyau (cookies Secure, WebSocket wss).
    tailscaleServe: `sudo tailscale serve --bg https+insecure://127.0.0.1:${config.httpsPort}`,
    tailscaleServeOff: "sudo tailscale serve --https=443 off",
    cloudflaredQuick: `cloudflared tunnel --url http://127.0.0.1:${port}`,
    cloudflaredNamed: [
      "cloudflared tunnel login",
      "cloudflared tunnel create noyau",
      `cloudflared tunnel route dns noyau ${name}`,
      `cloudflared tunnel run --url http://127.0.0.1:${port} noyau`,
    ],
    noyauProxy: `noyau config set behind-proxy true && noyau config set public-url https://${name}`,
    caddy: `${name} {\n    reverse_proxy 127.0.0.1:${port}\n}`,
    nginx: [
      "server {",
      "    listen 443 ssl http2;",
      `    server_name ${name};`,
      `    ssl_certificate     /etc/letsencrypt/live/${name}/fullchain.pem;`,
      `    ssl_certificate_key /etc/letsencrypt/live/${name}/privkey.pem;`,
      "    client_max_body_size 200m;",
      "    location / {",
      `        proxy_pass http://127.0.0.1:${port};`,
      "        proxy_http_version 1.1;",
      "        proxy_set_header Host $host;",
      "        proxy_set_header X-Forwarded-Proto $scheme;",
      "        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;",
      "        proxy_set_header X-Forwarded-Host $host;",
      "        proxy_set_header Upgrade $http_upgrade;",
      "        proxy_set_header Connection \"upgrade\";",
      "        proxy_read_timeout 1d;",
      "    }",
      "}",
    ].join("\n"),
    certbotNginx: `sudo certbot --nginx -d ${name}`,
    certbotStandalone: `sudo certbot certonly --standalone -d ${name}`,
    // Le service tourne sous l'utilisateur : il lit une copie des fichiers de Let's Encrypt (root seul).
    directCert: [
      `sudo install -D -m 600 -o "$USER" /etc/letsencrypt/live/${name}/fullchain.pem ~/.noyau/data/certs/fullchain.pem`,
      `sudo install -D -m 600 -o "$USER" /etc/letsencrypt/live/${name}/privkey.pem ~/.noyau/data/certs/privkey.pem`,
      "noyau config set tls-cert ~/.noyau/data/certs/fullchain.pem",
      "noyau config set tls-key ~/.noyau/data/certs/privkey.pem",
      `noyau config set public-url https://${name}${port === 443 ? "" : `:${port}`}`,
    ],
  };
}

export function securityAudit({ mode, config, auth = {}, admins = [] }) {
  const items = [];
  const add = (id, level, text, fix = null) => items.push({ id, level, text, fix });
  if (!EXPOSED_MODES.has(mode)) {
    add("scope", "ok", mode === "vpn" ? "Accessible seulement aux appareils de ton VPN." : "Accessible seulement depuis le réseau local.");
  } else {
    add("scope", "warn", "Noyau est joignable depuis Internet, sans VPN. Les agents ont accès aux fichiers et au terminal de cette machine : protège chaque compte.");
    if (!config.publicUrl) add("public-url", "danger", "Aucune URL publique enregistrée : le QR code du téléphone et la vérification ne savent pas où aller.", "Indique l'URL publique ci-dessus.");
    else if (!config.publicUrl.startsWith("https://")) add("public-url", "danger", "L'URL publique n'est pas en HTTPS : mots de passe et cookies circuleraient en clair.", "Mets le HTTPS devant (tunnel, Caddy, Let's Encrypt).");
    if (auth.signup === "open") add("signup", "danger", "Inscriptions ouvertes : n'importe qui sur Internet peut créer un compte.", "Administration > Comptes > Inscriptions : Fermées ou Sur validation.");
    else if (auth.signup === "approval") add("signup", "warn", "Inscriptions sur validation : chaque demande attend ton accord.", "Ferme-les si tu n'attends personne.");
    else add("signup", "ok", "Inscriptions fermées : on n'entre que sur invitation.");
    if (auth.picker) add("picker", "warn", "L'écran de connexion affiche la liste des comptes à tout visiteur.", "Administration > Comptes : masquer la liste des comptes.");
    const without = admins.filter((admin) => !admin.passkeys);
    if (without.length) add("passkey", "warn", `Administrateur sans passkey : ${without.map((admin) => admin.name).join(", ")}. Une passkey (Face ID, empreinte, clé de sécurité) remplace le mot de passe et résiste au hameçonnage ; Noyau n'a pas de code à usage unique (TOTP).`, "Réglages > Cet appareil > Passkeys : ajouter une passkey.");
    else if (admins.length) add("passkey", "ok", "Chaque administrateur a une passkey.");
    if (mode === "tunnel") add("access", "warn", "Conseillé : Cloudflare Access devant le sous-domaine (connexion par e-mail avant même d'atteindre Noyau).", "Cloudflare Zero Trust > Access > Applications.");
    if (mode === "direct") add("direct", "warn", "Port ouvert sur Internet : un reverse proxy ou un tunnel ajoutent une couche (journaux, filtrage). Garde Noyau à jour (noyau update).");
  }
  add("throttle", "ok", `Tentatives de connexion limitées : 20 échecs par adresse et 5 par identifiant toutes les 15 minutes${proxiedMode(mode) ? ", comptés sur l'adresse réelle du visiteur transmise par le proxy" : ""}.`);
  return items;
}
