// SPDX-License-Identifier: AGPL-3.0-only
// Cloudflare Pages Function: /api/contact
// Verifies Cloudflare Turnstile (when TURNSTILE_SECRET_KEY is configured) and forwards inquiries via Brevo.
// Messages are counted in D1 (binding CONTACT_DB, table in apps/site/contact-limits.sql); without it nothing is sent.

const EMAIL_RE = /^[^\s@<>"',;]{1,64}@[^\s@<>"',;]{1,190}\.[a-z0-9-]{2,24}$/i;
const TOPICS = new Set(["enterprise", "waitlist", "support", "other"]);
const DAY_MS = 86_400_000;
const MAX_PER_SENDER = 5;
// The Brevo quota also carries the sign-in codes of Noyau Connect: the form only gets a share of it.
const MAX_PER_DAY = 100;
const WRITE_US = "Please write to contact@getnoyau.com.";

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

// One IPv6 client usually holds a whole /64, so the last four groups do not make a new sender.
function senderOf(ip) {
  if (!ip.includes(":")) return ip;
  const [head, tail = ""] = new URL(`http://[${ip}]`).hostname.slice(1, -1).split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  return [...left, ...Array(8 - left.length - right.length).fill("0"), ...right].slice(0, 4).join(":");
}

// The address itself is never stored, only a keyed hash, removed once its 24 hours are over and another message arrives.
async function senderKey(env, ip) {
  const bytes = new TextEncoder().encode(`${env.BREVO_API_KEY}:${senderOf(ip)}`);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return `sender:${[...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

// Counts one message and returns false, without writing, once the limit of the current 24 hours is reached.
async function take(db, key, limit, time) {
  const row = await db.prepare(`INSERT INTO contact_limits (key, count, window_start) VALUES (?1, 1, ?2)
    ON CONFLICT(key) DO UPDATE SET count = CASE WHEN window_start <= ?3 THEN 1 ELSE count + 1 END, window_start = CASE WHEN window_start <= ?3 THEN ?2 ELSE window_start END
    WHERE window_start <= ?3 OR count < ?4
    RETURNING count`).bind(key, time, time - DAY_MS, limit).first();
  return Boolean(row);
}

// Returns null when the message may be sent, otherwise the answer to give.
async function refusedByLimit(env, ip) {
  const db = env.CONTACT_DB;
  const time = Date.now();
  const full = () => json({ error: `Too many messages today. ${WRITE_US}` }, 429);
  try {
    const day = await db.prepare("SELECT count FROM contact_limits WHERE key = 'all' AND window_start > ?1").bind(time - DAY_MS).first();
    if (day && day.count >= MAX_PER_DAY) return full();
    if (!await take(db, await senderKey(env, ip), MAX_PER_SENDER, time)) return full();
    if (!await take(db, "all", MAX_PER_DAY, time)) return full();
    await db.prepare("DELETE FROM contact_limits WHERE window_start <= ?1").bind(time - DAY_MS).run();
    return null;
  } catch {
    return json({ error: `Could not deliver your message right now. ${WRITE_US}` }, 503);
  }
}

export async function onRequestGet({ env }) {
  return json({
    turnstileSiteKey: String(env.TURNSTILE_SITE_KEY || "").trim(),
    configured: Boolean(env.BREVO_API_KEY && env.CONTACT_DB),
  });
}

export async function onRequestPost({ request, env }) {
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Invalid request payload." }, 400);
  }

  // Honeypot trap for bots.
  if (typeof body?.website === "string" && body.website.trim()) {
    return json({ ok: true });
  }

  const name = String(body?.name || "").replace(/[\r\n]+/g, " ").trim().slice(0, 120);
  const email = String(body?.email || "").trim().toLowerCase().slice(0, 200);
  const company = String(body?.company || "").replace(/[\r\n]+/g, " ").trim().slice(0, 120);
  const teamSize = String(body?.teamSize || "").replace(/[\r\n]+/g, " ").trim().slice(0, 40);
  const topic = TOPICS.has(body?.topic) ? body.topic : "enterprise";
  const message = String(body?.message || "").trim().slice(0, 4000);
  const turnstileToken = String(body?.turnstileToken || "").trim();

  if (!name) return json({ error: "Please enter your name." }, 400);
  if (!EMAIL_RE.test(email)) return json({ error: "Please enter a valid email address." }, 400);
  if (topic !== "waitlist" && message.length < 8) {
    return json({ error: "Please add a short message about your needs." }, 400);
  }

  if (env.TURNSTILE_SECRET_KEY) {
    if (!turnstileToken) return json({ error: "Please complete the human verification." }, 400);
    const verifyForm = new URLSearchParams({
      secret: env.TURNSTILE_SECRET_KEY,
      response: turnstileToken,
    });
    const ip = request.headers.get("CF-Connecting-IP");
    if (ip) verifyForm.set("remoteip", ip);
    const verifyRes = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: verifyForm.toString(),
    });
    const verifyData = await verifyRes.json().catch(() => null);
    if (!verifyData?.success) {
      return json({ error: "Verification failed. Please retry the check." }, 400);
    }
  }

  if (!env.BREVO_API_KEY || !env.CONTACT_DB) {
    return json({ error: `Direct contact form is being finalized. ${WRITE_US}` }, 503);
  }
  const refused = await refusedByLimit(env, request.headers.get("CF-Connecting-IP") || "unknown");
  if (refused) return refused;

  const toEmail = String(env.CONTACT_TO || "contact@getnoyau.com").trim();
  const fromEmail = String(env.CONTACT_FROM || "noreply@getnoyau.com").trim();
  const topicLabel = { enterprise: "Enterprise", waitlist: "Noyau Connect waitlist", support: "Support", other: "Contact" }[topic];
  const lines = [
    `Topic: ${topicLabel}`,
    `Name: ${name}`,
    `Email: ${email}`,
    company ? `Company: ${company}` : null,
    teamSize ? `Team size: ${teamSize}` : null,
    "",
    message || "(Waitlist signup)",
  ].filter((line) => line !== null).join("\n");

  const mailRes = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: { "Content-Type": "application/json", "api-key": env.BREVO_API_KEY },
    body: JSON.stringify({
      sender: { name: "Noyau Website", email: fromEmail },
      to: [{ email: toEmail, name: "Noyau Team" }],
      replyTo: { email, name },
      subject: `[Noyau · ${topicLabel}] ${company ? `${company} — ` : ""}${name}`,
      textContent: lines,
    }),
  });

  if (!mailRes.ok) {
    return json({ error: "Could not deliver your message right now. Please try again or write to contact@getnoyau.com." }, 502);
  }

  return json({ ok: true });
}
