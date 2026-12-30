# Access from outside

Noyau works with or without a VPN. You choose the mode in the setup wizard ("Remote access" step) or in **Settings > Remote access** (administrators). The commands shown there are ready to copy, with your domain.

| Mode | `exposure` value | Reachable from | Open port | HTTPS | `behind-proxy` |
| --- | --- | --- | --- | --- | --- |
| Local network only | `local` | Home Wi-Fi | none | Noyau local certificate | no |
| VPN (Tailscale, WireGuard) | `vpn` | your devices on the VPN | none (Tailscale) / UDP 51820 (WireGuard) | `tailscale serve` or local certificate | no |
| Tunnel (Cloudflare) | `tunnel` | Internet | none | Cloudflare | yes |
| Reverse proxy (Caddy, Nginx) | `proxy` | Internet | 80, 443 | Let's Encrypt via the proxy | yes |
| Built-in HTTPS | `direct` | Internet | 443 → `https-port` | Let's Encrypt loaded by Noyau | no |

From the command line:

```bash
noyau config set exposure tunnel             # local | vpn | tunnel | proxy | direct
noyau config set public-url https://noyau.example.com
noyau service restart                        # the mode applies on restart
noyau expose                                 # mode, URL, phone address, command to run
noyau expose check                           # real check from the public URL
```

`exposure` also sets `behind-proxy` (yes for `tunnel` and `proxy`). Equivalent variables: `NOYAU_EXPOSURE`, `NOYAU_PUBLIC_URL`, `NOYAU_TLS_CERT_FILE`, `NOYAU_TLS_KEY_FILE`.

## 1. Local network only

The default. Noyau serves HTTPS with its own local authority; each device installs `/noyau-ca.cer` once (or accepts the browser warning). Nothing can be reached from outside the home.

### Easy address: https://noyau.local

Noyau can open at `https://noyau.local` on the computer that runs it, without a port or a browser warning. Turn it on in **Administration > Remote access**, from that computer, or in a terminal:

```bash
noyau easy-address enable      # lists what will change, asks once, needs one password at most
noyau easy-address status      # active, partly active with the reason, or off
noyau easy-address disable     # puts the computer back as it was
```

- Your browsers trust a certificate authority that belongs to this installation and is valid for that single name. Restart them once.
- The address with a port keeps working. If another program uses port 443, nothing is changed.
- A second Noyau on the same network gets `noyau-2.local`.
- It is a new address for your browser, so you sign in again.
- Tried on macOS 15 and 26 and on Ubuntu 24.04. It has never been tried on Fedora, Arch or openSUSE.
- It is not available on Windows yet.
- On macOS, answer **Allow** when Chrome or Firefox asks to find devices on local networks: otherwise the page never answers.
- For phones and other computers, open **Settings > Connect a phone**: it gives the certificate, its fingerprint and the steps. Noyau must listen on the local network.

## 2. VPN

**Tailscale** (the simplest, no open port):

```bash
sudo tailscale up
# Real certificate, nothing to install on the phone: Tailscale console > DNS > HTTPS Certificates, then
sudo tailscale serve --bg https+insecure://127.0.0.1:4243
```

- Noyau detects the tailnet address (`100.x`) and the `https://<machine>.<tailnet>.ts.net` URL served by `tailscale serve`; the phone QR code uses it first.
- `https+insecure`: Tailscale relays over TLS to Noyau's HTTPS port, which keeps `Secure` cookies and `wss` WebSockets working.
- Without `tailscale serve`: `https://100.x.y.z:4243` with the local certificate.
- To stop: `sudo tailscale serve --https=443 off`.

**WireGuard** (recommended for maximum security with no third party): no HTTP/HTTPS port is exposed to the Internet — only a single silent UDP port (`51820`) is open, dropping unauthenticated packets so it stays invisible to port scanners.

Three simple ways to run a WireGuard server at home:

1. **Built into your router / ISP box (easiest, no extra hardware)**:
   - **Freebox**: *Freebox OS > Settings > Advanced mode > VPN Server > WireGuard* → enable the server, create one profile per device, and scan the QR code in the WireGuard app (iOS, Android, macOS, Windows).
   - **FRITZ!Box, UniFi, GL.iNet, OpenWrt, Synology NAS**: enable the built-in WireGuard server, create a peer per device and scan the QR code.
2. **On a Raspberry Pi or your Linux server (if your ISP router lacks WireGuard)**:
   - **PiVPN**: `curl -L https://install.pivpn.io | bash` (pick WireGuard), then `pivpn add` and `pivpn -qr` to display the QR code for your phone.
   - **wg-easy (Docker)**: lightweight web UI to create/revoke devices and display their QR codes.
   - On your router, forward **only UDP port `51820`** to the Pi/server (and use a DynDNS name — your router's built-in one or DuckDNS — if your public IP changes).
3. **Zero port forwarding**: use **Tailscale** above (built on WireGuard, no open port required).

WireGuard best practices with Noyau:

- **One key per device**: create a separate peer for your phone, tablet and laptop so a lost device can be revoked without disrupting the others.
- **Split-tunnel (`AllowedIPs`)**: restrict `AllowedIPs` to your LAN subnet (e.g. `192.168.1.0/24`) so only Noyau traffic uses the VPN while regular mobile traffic stays direct.
- **MTU `1280`**: if pages hang on macOS or cellular networks, add `MTU = 1280` under `[Interface]` in the client profile.
- **On-Demand**: enable *On-Demand* (off home Wi-Fi) in the iOS/Android WireGuard app so Noyau stays reachable automatically when away.
- Noyau detects `wg*` interfaces and offers their address; then set `noyau config set exposure vpn` (never expose plain HTTP port `4242` directly to the Internet).

## 3. Tunnel without opening a port (Cloudflare Tunnel)

Instant trial, no account needed (random `trycloudflare.com` address that changes on every run):

```bash
cloudflared tunnel --url http://127.0.0.1:4242
```

Fixed address on your domain (free Cloudflare account):

```bash
cloudflared tunnel login
cloudflared tunnel create noyau
cloudflared tunnel route dns noyau noyau.example.com
cloudflared tunnel run --url http://127.0.0.1:4242 noyau
sudo cloudflared service install   # so that it runs permanently
```

Then `exposure=tunnel` and `public-url=https://noyau.example.com`. Recommended: **Cloudflare Access** in front of the subdomain (Zero Trust > Access > Applications), an e-mail login before even reaching Noyau.

## 4. Direct exposure

The domain points (A/AAAA record) to this machine.

**Reverse proxy**: Caddy obtains and renews the Let's Encrypt certificate on its own:

```caddy
noyau.example.com {
    reverse_proxy 127.0.0.1:4242
}
```

Nginx (terminal WebSockets included), certificate with `sudo certbot --nginx -d noyau.example.com`:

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

- Noyau then listens on `127.0.0.1`: only the proxy can reach it.
- Proxy on another machine or in Docker: add its address to `trust-proxy` (`docker-compose.yml` sets `loopback, uniquelocal`). Otherwise Noyau ignores `X-Forwarded-*`.
- Details: [install.md, Behind a reverse proxy](install.md#behind-a-reverse-proxy).

**Built-in HTTPS**: without a proxy, Noyau loads the Let's Encrypt certificate itself:

```bash
sudo certbot certonly --standalone -d noyau.example.com      # port 80 open for the duration of the request
sudo install -D -m 600 -o "$USER" /etc/letsencrypt/live/noyau.example.com/fullchain.pem ~/.noyau/data/certs/fullchain.pem
sudo install -D -m 600 -o "$USER" /etc/letsencrypt/live/noyau.example.com/privkey.pem ~/.noyau/data/certs/privkey.pem
noyau config set exposure direct
noyau config set tls-cert ~/.noyau/data/certs/fullchain.pem
noyau config set tls-key ~/.noyau/data/certs/privkey.pem
noyau config set public-url https://noyau.example.com
```

Forward port 443 on your box to `https-port` (4243). On renewal, copy the files again (`certbot renew --deploy-hook`) then restart Noyau.

## Real check

"Check access" (Settings) and `noyau expose check [url]` call the public URL the way the phone would, then check:

| Item | What is checked |
| --- | --- |
| Access | The URL responds and really leads to **this** instance (identifier `data/instance-id`), not to another service. An HTTP → HTTPS redirect is followed and reported. |
| Certificate | Trusted by devices (Let's Encrypt, Cloudflare, Tailscale), or Noyau local authority (to be installed), upcoming expiry (last third of its lifetime, at most 14 days). |
| Cookies | The `Secure; HttpOnly; SameSite` test cookie comes back intact (proxy that filters `Set-Cookie`). |
| Proxy headers | `tunnel`/`proxy` modes: `X-Forwarded-Proto`, `-For`, `-Host` received from a trusted proxy; Noyau sees the visitor's real address. |
| WebSocket | `wss` established all the way to Noyau (terminals, live streams): `Upgrade`/`Connection` forwarded. |

Exit code 0 if everything works, 1 otherwise. The check applies to the running server: restart Noyau first after changing the mode.

Public probe used (no authentication, reveals nothing else): `GET /api/exposure/probe` and WebSocket `/ws/exposure-probe`.

## Security when Noyau is exposed without a VPN

Agents have access to the machine's files and terminal. In `tunnel`, `proxy` and `direct` modes, the page shows a security summary:

- **Sign-ups**: closed or requiring approval (Settings > Administration). Open = danger.
- **Account list** on the sign-in screen: hide it.
- **Passkey** for each administrator (Face ID, fingerprint, security key): replaces the password and resists phishing. Noyau has no TOTP code.
- **Public URL over HTTPS** is mandatory.
- **Sign-in attempt limiting** (already in place): 20 failures per address and 5 per username every 15 minutes, counted on the visitor's real address forwarded by a trusted proxy (and no longer on the proxy's address, which blocked everyone at once).
- Tunnel: Cloudflare Access recommended. Direct: keep Noyau up to date (`noyau update`).

## Phone and app

The QR code (wizard, Settings, `noyau qr`) picks the right address for the mode:

1. `public-url` if it is set (tunnel, proxy, direct, or VPN with a name);
2. in VPN mode: the `tailscale serve` URL, otherwise the VPN address `https://100.x.y.z:4243`;
3. otherwise the local network address on the HTTPS port.

The Android / iPhone app pairs with this address ("Server" screen): it requires `https://` and an origin without a path, and the page reports it if the URL is not suitable. With a VPN, turn on the VPN on the phone before scanning; with the local certificate, install `/noyau-ca.cer` on the phone.
