// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Pure logic of outside access (modes, phone URL, commands, security summary),
// shared by the server and the browser demo: no Node dependency.
export const EXPOSURE_MODES = ["local", "vpn", "tunnel", "proxy", "direct"];
// Reachable from the Internet without a VPN: security warnings apply.
export const EXPOSED_MODES = new Set(["tunnel", "proxy", "direct"]);
// The tunnel and the reverse proxy terminate HTTPS in front of Noyau.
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

/** The native app requires an HTTPS origin with no path: null if the address is fine. */
export function nativeUrlProblem(url) {
  let parsed;
  try { parsed = new URL(url); } catch { return "Invalid URL."; }
  if (parsed.protocol !== "https:") return "The app requires an https:// address.";
  if (parsed.pathname !== "/" && parsed.pathname !== "") return "The app requires a URL without a path (Noyau at the domain root).";
  return null;
}

export function exposureCommands({ config, domain = "" }) {
  const name = domain || (config.publicUrl ? new URL(config.publicUrl).host : "noyau.example.com");
  const port = config.port;
  return {
    tailscaleUp: "sudo tailscale up",
    // https+insecure: Tailscale relays over TLS to Noyau's local certificate (Secure cookies, WebSocket wss).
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
    // The service runs as the user: it reads a copy of the Let's Encrypt files (root only).
    directCert: [
      `sudo install -D -m 600 -o "$USER" /etc/letsencrypt/live/${name}/fullchain.pem ~/.noyau/data/certs/fullchain.pem`,
      `sudo install -D -m 600 -o "$USER" /etc/letsencrypt/live/${name}/privkey.pem ~/.noyau/data/certs/privkey.pem`,
      "noyau config set tls-cert ~/.noyau/data/certs/fullchain.pem",
      "noyau config set tls-key ~/.noyau/data/certs/privkey.pem",
      `noyau config set public-url https://${name}${port === 443 ? "" : `:${port}`}`,
    ],
  };
}

/** @param {{ mode: string, config: any, auth?: { signup?: string, picker?: boolean }, admins?: any[] }} input */
export function securityAudit({ mode, config, auth = {}, admins = [] }) {
  const items = [];
  const add = (id, level, text, fix = null) => items.push({ id, level, text, fix });
  if (!EXPOSED_MODES.has(mode)) {
    add("scope", "ok", mode === "vpn" ? "Accessible only to devices on your VPN." : "Accessible only from the local network.");
  } else {
    add("scope", "warn", "Noyau is reachable from the Internet without a VPN. Agents have access to files and the terminal on this machine: protect every account.");
    if (!config.publicUrl) add("public-url", "danger", "No public URL configured: the phone QR code and verification do not know where to connect.", "Enter the public URL above.");
    else if (!config.publicUrl.startsWith("https://")) add("public-url", "danger", "The public URL does not use HTTPS: passwords and cookies would be sent unencrypted.", "Put HTTPS in front (tunnel, Caddy, Let's Encrypt).");
    if (auth.signup === "open") add("signup", "danger", "Open sign-ups: anyone on the Internet can create an account.", "Administration > Accounts > Sign-ups: Closed or On approval.");
    else if (auth.signup === "approval") add("signup", "warn", "Sign-ups need approval: every request waits for your OK.", "Close them if you're not expecting anyone.");
    else add("signup", "ok", "Closed sign-ups: invite-only access.");
    if (auth.picker) add("picker", "warn", "The login screen shows the account list to any visitor.", "Administration > Accounts: hide the account list.");
    const without = admins.filter((admin) => !admin.passkeys);
    if (without.length) add("passkey", "warn", `Administrator without a passkey: ${without.map((admin) => admin.name).join(", ")}. A passkey (Face ID, fingerprint, security key) replaces passwords and resists phishing; Noyau does not use TOTP codes.`, "Settings > This device > Passkeys: add a passkey.");
    else if (admins.length) add("passkey", "ok", "Every administrator has a passkey.");
    if (mode === "tunnel") add("access", "warn", "Recommended: Cloudflare Access in front of the subdomain (email login before even reaching Noyau).", "Cloudflare Zero Trust > Access > Applications.");
    if (mode === "direct") add("direct", "warn", "Port exposed to the Internet: a reverse proxy or tunnel adds a layer (logs, filtering). Keep Noyau updated (noyau update).");
  }
  add("throttle", "ok", `Login attempts are rate-limited: 20 failures per IP and 5 per account every 15 minutes${proxiedMode(mode) ? ", counted on the real visitor IP forwarded by the proxy" : ""}.`);
  return items;
}
