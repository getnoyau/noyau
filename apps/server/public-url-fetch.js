// SPDX-License-Identifier: AGPL-3.0-only
import dns from 'node:dns/promises';
import https from 'node:https';
import net from 'node:net';

// Resolve and pin the public IPv4 address to the TLS connection: checking DNS
// separately from fetch would allow DNS rebinding into the local network.
function publicIPv4(ip) {
  if (net.isIP(ip) !== 4) return false;
  const [a,b,c] = ip.split('.').map(Number);
  return !(a === 0 || a === 10 || a === 127 || a >= 224 || a === 100 && b >= 64 && b <= 127 || a === 169 && b === 254 || a === 172 && b >= 16 && b <= 31 || a === 192 && (b === 168 || b === 0 || b === 88 && c === 99) || a === 198 && (b === 18 || b === 19 || b === 51 && c === 100) || a === 203 && b === 0 && c === 113);
}
export function publicTarget(value) {
  let url; try { url = new URL(value); } catch { throw new Error("Invalid recipe link."); }
  if (url.protocol !== 'https:' || url.username || url.password || url.port && url.port !== '443' || url.href.length > 2000 || net.isIP(url.hostname.replace(/^\[|\]$/g, '')) || !url.hostname.includes('.') || /(?:^|\.)(?:localhost|local|internal|lan)$/i.test(url.hostname)) throw new Error('A public HTTPS URL is required.');
  url.hash = ''; return url;
}
// Each redirect hop is checked like the first URL; none is followed unless `redirects` allows it.
export async function safePublicFetch(value, { headers = {}, signal, maxBytes = 2 * 1024 * 1024, tooLarge, redirects = 0, resolve4 = (host) => dns.resolve4(host), request = pinnedHttpsRequest } = {}) {
  let url = publicTarget(value);
  for (let hop = 0; ; hop += 1) {
    const addresses = await resolve4(url.hostname);
    if (!addresses.length || addresses.some(ip => !publicIPv4(ip))) throw new Error('Non-public network addresses are not allowed.');
    const response = await request(url, { address: addresses[0], family: 4, headers, signal, maxBytes, ...(tooLarge ? { tooLarge } : {}) });
    const location = [301, 302, 303, 307, 308].includes(response.status) ? response.headers.get('location') : null;
    if (!location || hop >= redirects) return response;
    url = publicTarget(new URL(location, url).href);
  }
}

// HTTPS request whose socket can only connect to the already-validated address (TLS still checks the hostname).
// agent: false so a pooled socket opened for another address is never reused.
export function pinnedHttpsRequest(value, { address, family = net.isIP(address), method = 'GET', headers = {}, body, signal, maxBytes = 2 * 1024 * 1024, tooLarge = "Page too large.", ca } = {}) {
  const url = value instanceof URL ? value : new URL(value);
  if (url.protocol !== 'https:' || !net.isIP(address)) return Promise.reject(new Error('Invalid pinned address.'));
  const lookup = (_host, opts, cb) => opts?.all ? cb(null, [{ address, family }]) : cb(null, address, family);
  return new Promise((resolve, reject) => {
    let isAnswered = false;
    const req = https.request(url, { method, headers, signal, lookup, agent: false, ...(ca ? { ca } : {}) }, res => {
      isAnswered = true;
      const status = res.statusCode || 500; const responseHeaders = new Headers();
      for (const [name, value] of Object.entries(res.headers)) if (value !== undefined) responseHeaders.set(name, Array.isArray(value) ? value.join(', ') : String(value));
      const chunks = []; let size = 0;
      res.on('data', chunk => { size += chunk.length; if (size > maxBytes) { res.destroy(new Error(tooLarge)); return; } chunks.push(chunk); });
      res.on('error', reject); res.on('end', () => {
        // Response refuses codes outside 200-599 (LinkedIn answers 999): thrown here, it would stop the server.
        if (status < 200 || status > 599) { reject(Object.assign(new Error(`Unexpected HTTP status ${status}.`), { status })); req.destroy(); return; }
        resolve(new Response([204,205,304].includes(status) ? null : Buffer.concat(chunks), { status, headers: responseHeaders }));
        req.destroy(); // what is left of the body has no reader any more
      });
    });
    // A server may answer before the whole stream is sent: its answer counts, and a write that fails after it does not.
    // One that closes at once with unread data can lose its own answer (TCP reset): that still rejects.
    // A cut answer still rejects, through the response's own error.
    req.on('error', error => { if (!(isAnswered && ['EPIPE', 'ECONNRESET'].includes(error.code))) reject(error); });
    if (typeof body?.pipe === 'function') { body.on('error', error => req.destroy(error)); req.on('close', () => body.destroy()); body.pipe(req); return; }
    if (body !== undefined && body !== null) req.write(body); req.end();
  });
}
