// SPDX-License-Identifier: AGPL-3.0-only
import { blocks, definePlugin } from "@getnoyau/plugin-sdk";

const ALLOWED_HOSTS = new Set(["hooks.slack.com", "discord.com"]);

async function sendAlert({ title, body, level = "info" }, ctx) {
  const rawUrl = String(ctx.settings?.webhookUrl || "").trim();
  if (!rawUrl) throw new Error("Configure a Slack or Discord webhook URL in plugin settings first.");
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== "https:" || !ALLOWED_HOSTS.has(parsed.hostname)) {
    throw new Error("Only https://hooks.slack.com or https://discord.com webhooks are allowed.");
  }
  const prefix = level === "success" ? "[OK]" : level === "warning" ? "[WARN]" : "[INFO]";
  const text = `${prefix} **${String(title || "").slice(0, 120)}**\n${String(body || "").slice(0, 1500)}`;
  const payload = parsed.hostname === "discord.com" ? { content: text } : { text };
  const res = await fetch(rawUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`Webhook rejected with HTTP ${res.status}.`);
  const sent = ((await ctx.storage.get("sentCount")) || 0) + 1;
  await ctx.storage.set("sentCount", sent);
  await ctx.storage.set("lastSentAt", new Date().toISOString());
  return { ok: true, sentCount: sent };
}

export default definePlugin({
  tools: { send_alert: sendAlert },
  actions: { send_alert: sendAlert },
  views: {
    home: async (_payload, ctx) => {
      const sent = (await ctx.storage.get("sentCount")) || 0;
      const channel = ctx.settings?.channelLabel || "#noyau-agents";
      return blocks.view(
        "Slack & Discord Alerts",
        blocks.text("Agents can call the send_alert MCP tool whenever a build finishes or needs human approval."),
        blocks.stat("Alerts sent", String(sent), channel),
        blocks.divider(),
        blocks.form(
          "send_alert",
          [
            { key: "title", label: "Title", type: "text", placeholder: "PR #42 ready for review" },
            { key: "body", label: "Message", type: "text", placeholder: "All unit tests and e2e checks passed." },
          ],
          "Send test alert",
        ),
      );
    },
  },
});
