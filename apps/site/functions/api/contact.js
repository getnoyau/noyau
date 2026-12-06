// SPDX-License-Identifier: AGPL-3.0-only
// Cloudflare Pages Function: /api/contact
// Verifies Cloudflare Turnstile (when TURNSTILE_SECRET_KEY is configured) and forwards inquiries via Brevo.

const EMAIL_RE = /^[^\s@<>"',;]{1,64}@[^\s@<>"',;]{1,190}\.[a-z0-9-]{2,24}$/i;
const TOPICS = new Set(["enterprise", "waitlist", "support", "other"]);

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

export async function onRequestGet({ env }) {
  return json({
    turnstileSiteKey: String(env.TURNSTILE_SITE_KEY || "").trim(),
    configured: Boolean(env.BREVO_API_KEY),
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

  if (!env.BREVO_API_KEY) {
    return json({ error: "Direct contact form is being finalized. Please write to contact@getnoyau.com." }, 503);
  }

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
