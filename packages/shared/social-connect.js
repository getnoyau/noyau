// SPDX-License-Identifier: AGPL-3.0-only
// The "Connect to Social" stage every brand account playbook ends with: one definition, copied into each file by
// scripts/sync-social-connect.mjs and checked for drift by apps/server/playbooks.test.js.
export const SOCIAL_CONNECT_BOOKS = { "instagram-account": "Instagram", "tiktok-account": "TikTok", "x-account": "X", "facebook-page": "Facebook", "linkedin-page": "LinkedIn", "youtube-channel": "YouTube" };

// English is the source text; the release translates, so the other languages carry it until then.
const text = (en) => ({ en, fr: en, es: en, de: en });
const WHEN = { connectSocial: ["yes"] };

export function socialConnect(network, lastStep) {
  return {
    stage: { id: "connect", title: text("Connect to Social") },
    setting: {
      id: "connectSocial", type: "choice", recommend: "yes",
      question: text("Connect this account to Social when it is ready?"),
      why: text("Social can then read the account and schedule posts for this project, without you setting up any API yourself."),
      options: [{ id: "yes", label: text("Yes, connect it through Zernio") }, { id: "no", label: text("No, leave it unconnected") }],
    },
    access: {
      id: "zernio", service: "Zernio", verify: "present", optional: true, when: WHEN, title: text("Zernio API key"), url: "https://zernio.com",
      scopes: [text("Sign up or sign in at zernio.com (free plan, no card)"), text("Settings > API keys > Create key, then paste it here")],
      tips: text("Skipped when this project already has a Zernio key in its vault."), revokeUrl: "https://zernio.com",
      fields: [{ name: "ZERNIO_API_KEY", label: text("API key") }],
    },
    steps: [
      { id: "zernio-key", kind: "access", stage: "connect", access: "zernio", when: WHEN, title: text("Zernio access") },
      { id: "social-route", kind: "auto", stage: "connect", lane: "social", needs: [lastStep], when: WHEN, title: text(`Choose the Social route for ${network}`),
        detail: text(`Check that the Social plugin is installed (node scripts/noyau-agent.mjs plugins list; install it if missing). Use Zernio, which Social supports for ${network}: the account you just created is the one to link. Do not ask the founder anything here.`) },
      { id: "zernio-account", kind: "founder", stage: "connect", needs: ["social-route", "zernio-key"], when: WHEN, minutes: 2, url: "https://zernio.com", title: text(`Authorize the ${network} account in Zernio`),
        detail: text(`Zernio > Accounts > Connect > ${network}: sign in to the account and accept the permissions (the sign-in and any code stay yours). Nothing else to copy.`) },
      { id: "social-link", kind: "auto", stage: "connect", lane: "social", needs: ["zernio-account"], when: WHEN, access: "zernio", title: text("Link Zernio in Social for this project"),
        detail: text("Run node scripts/noyau-agent.mjs plugins connect noyau-social zernio --vault <entry> ZERNIO_API_KEY --project <this project>: it goes through the connection request, so the owner approves on the card and the agent never sees the key. If the key is not in the vault, run vault request Zernio ZERNIO_API_KEY first: the founder types it in Noyau, never in chat.") },
      { id: "social-verify", kind: "auto", stage: "connect", lane: "social", needs: ["social-link"], when: WHEN, title: text(`Check that Social reads the ${network} account`),
        detail: text(`Open the project in Social and confirm the ${network} account is listed and its figures appear. If not, say what is missing and retry the link; report the result to the founder in one line.`) },
    ],
  };
}

// The book with the stage added or refreshed (idempotent): everything the stage owns is replaced, nothing else touched.
export function withSocialConnect(book, network) {
  const owned = (item) => item.id === "connect" || item.id === "connectSocial" || item.id === "zernio";
  const kept = book.steps.filter((step) => step.stage !== "connect");
  const part = socialConnect(network, kept.at(-1).id);
  return {
    ...book,
    services: [...new Set([...(book.services || []), "zernio"])].sort(),
    stages: [...book.stages.filter((item) => !owned(item)), part.stage],
    settings: [...(book.settings || []).filter((item) => !owned(item)), part.setting],
    access: [...(book.access || []).filter((item) => !owned(item)), part.access],
    steps: [...kept, ...part.steps],
  };
}
