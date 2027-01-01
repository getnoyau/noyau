// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// What a change of the accounts followed in Social can name: its networks, and the services that read or publish there.
export const SOCIAL_NETWORKS = {
  instagram: "Instagram", tiktok: "TikTok", x: "X", youtube: "YouTube", facebook: "Facebook", linkedin: "LinkedIn", threads: "Threads", telegram: "Telegram", reddit: "Reddit",
};
export const SOCIAL_SERVICES = {
  zernio: "Zernio", buffer: "Buffer", instagram: "Instagram", facebook: "Facebook", threads: "Threads", youtube: "YouTube", x: "X", twitterapis: "TwitterAPIs", linkedin: "LinkedIn",
};
// Services billed for each account they read.
export const PAID_SOCIAL_SERVICES = ["x", "twitterapis"];
// Where Social knows an account from. An agent can write the project's folder and the agents' file itself: these two prove nothing.
export const SOCIAL_ORIGINS = ["service", "comments", "playbook", "folder", "agents", "none", "unknown"];
export const PROVEN_SOCIAL_ORIGINS = ["service", "comments", "playbook"];
