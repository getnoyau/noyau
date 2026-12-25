// SPDX-License-Identifier: AGPL-3.0-only
import { AI_CRAWLERS, CONTACT, DEMO, INSTALL, LANGS, PLAY_STORE, REPO, SITE, langTag } from "./constants.mjs";
import { FEATURES, ROUTES, USECASES } from "./routes.mjs";
import { SEO_COPY } from "./seo-pages.mjs";

const ORG_ID = `${SITE}/#organization`;
const WEBSITE_ID = `${SITE}/#website`;
const ORG_DESCRIPTION = "Noyau is a free, open-source (AGPL-3.0), self-hosted command center for AI coding agents (Claude Code, Codex, Gemini CLI, OpenCode and ACP agents) with shared cross-engine memory, inter-agent messaging, Linux bwrap sandboxing and an OpenAI-compatible model gateway.";

export function safeJsonLd(data) {
  const json = JSON.stringify(data)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026");
  return `<script type="application/ld+json">${json}</script>`;
}

export function buildRobotsTxt() {
  const aiAgents = AI_CRAWLERS.map((bot) => `User-agent: ${bot}\nAllow: /`).join("\n\n");
  return `# Public pages and documentation are open to search engines and AI answer bots.\n${aiAgents}\n\nUser-agent: *\nAllow: /\n\nSitemap: ${SITE}/sitemap.xml\n`;
}

export function stripMd(text) {
  return String(text || "")
    .replace(/```[\s\S]*?```/g, (block) => block.replace(/```[^\n]*\n?/, "").replace(/```$/, "").trim())
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/\|/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function parseMarkdownFaq(markdown) {
  const items = [];
  const sections = String(markdown || "").replace(/\r/g, "").split(/\n(?=## )/);
  for (const section of sections) {
    const match = section.match(/^## (.+?)\n+([\s\S]+)$/);
    if (!match) continue;
    const question = stripMd(match[1]);
    const answer = stripMd(match[2]);
    if (question && answer) items.push([question, answer]);
  }
  return items;
}

export function buildPageSchema({
  c,
  key,
  title,
  description,
  canonical,
  version,
  today,
  ogImage,
  faqItems = [],
  howTo = null,
  article = null,
  software = false,
  offers = null,
  breadcrumbs = [],
  extra = [],
}) {
  const lang = c.lang;
  const graph = [
    {
      "@type": "Organization",
      "@id": ORG_ID,
      name: "Noyau",
      url: `${SITE}/`,
      logo: {
        "@type": "ImageObject",
        url: `${SITE}${ogImage}`,
        width: 1200,
        height: 630,
      },
      description: ORG_DESCRIPTION,
      contactPoint: {
        "@type": "ContactPoint",
        contactType: "technical support",
        email: CONTACT,
        url: `${REPO}/issues`,
      },
      sameAs: [REPO],
    },
    {
      "@type": "WebSite",
      "@id": WEBSITE_ID,
      name: "Noyau",
      url: `${SITE}/`,
      description: ORG_DESCRIPTION,
      inLanguage: langTag(lang),
      publisher: { "@id": ORG_ID },
    },
  ];

  if (canonical) {
    graph.push({
      "@type": "WebPage",
      "@id": `${canonical}#webpage`,
      url: canonical,
      name: title,
      description,
      inLanguage: langTag(lang),
      dateModified: today,
      isPartOf: { "@id": WEBSITE_ID },
      about: { "@id": `${SITE}/#software` },
    });
  }

  if (breadcrumbs.length) {
    graph.push({
      "@type": "BreadcrumbList",
      itemListElement: breadcrumbs.map(([name, item], index) => ({
        "@type": "ListItem",
        position: index + 1,
        name,
        item,
      })),
    });
  }

  if (software) {
    graph.push({
      "@type": "SoftwareApplication",
      "@id": `${SITE}/#software`,
      name: "Noyau",
      description: ORG_DESCRIPTION,
      applicationCategory: "DeveloperApplication",
      applicationSubCategory: "AI Coding Agent Orchestration",
      operatingSystem: "Linux, macOS, Windows (WSL2), Docker",
      softwareVersion: version,
      dateModified: today,
      license: "https://spdx.org/licenses/AGPL-3.0-only.html",
      isAccessibleForFree: true,
      url: `${SITE}/`,
      downloadUrl: `${SITE}${ROUTES.download[lang] || ROUTES.download.en}`,
      codeRepository: REPO,
      screenshot: `${SITE}${ogImage}`,
      author: { "@id": ORG_ID },
      publisher: { "@id": ORG_ID },
      featureList: [
        "Runs Claude Code, Codex, Gemini CLI, OpenCode, Antigravity, Cursor, Copilot, Kiro, Grok Build, Pi and ACP agents in tmux",
        "Shared persistent memory per agent across engine switches",
        "Inter-agent message bus, delegation and live project/service map",
        "Multi-user server with roles, audit log and Linux bwrap sandboxing",
        "OpenAI-compatible /v1 model gateway and MCP server",
        "Installable web app (PWA), desktop app (Electron) for macOS, Windows and Linux, Android app on Google Play, iOS app coming soon",
      ],
      offers: offers || {
        "@type": "Offer",
        price: "0",
        priceCurrency: "EUR",
        availability: "https://schema.org/InStock",
        url: `${SITE}${ROUTES.download[lang] || ROUTES.download.en}`,
      },
    });
    // The Android client, published on Google Play.
    graph.push({
      "@type": "MobileApplication",
      "@id": `${SITE}/#android-app`,
      name: "Noyau",
      operatingSystem: "Android",
      applicationCategory: "DeveloperApplication",
      isAccessibleForFree: true,
      url: PLAY_STORE,
      installUrl: PLAY_STORE,
      downloadUrl: PLAY_STORE,
      author: { "@id": ORG_ID },
      publisher: { "@id": ORG_ID },
      isPartOf: { "@id": `${SITE}/#software` },
      offers: { "@type": "Offer", price: "0", priceCurrency: "EUR", availability: "https://schema.org/InStock", url: PLAY_STORE },
    });
  }

  if (article && canonical) {
    graph.push({
      "@type": article.type || "TechArticle",
      headline: article.headline || title,
      description,
      url: canonical,
      mainEntityOfPage: canonical,
      inLanguage: langTag(lang),
      dateModified: article.dateModified || today,
      image: `${SITE}${ogImage}`,
      author: { "@id": ORG_ID },
      publisher: { "@id": ORG_ID },
    });
  }

  if (howTo && howTo.steps?.length) {
    graph.push({
      "@type": "HowTo",
      name: howTo.name,
      description: howTo.description || description,
      totalTime: howTo.totalTime || "PT3M",
      estimatedCost: { "@type": "MonetaryAmount", currency: "EUR", value: "0" },
      step: howTo.steps.map(([name, text], index) => ({
        "@type": "HowToStep",
        position: index + 1,
        name,
        text,
        ...(canonical ? { url: `${canonical}#step-${index + 1}` } : {}),
      })),
    });
  }

  if (faqItems.length) {
    graph.push({
      "@type": "FAQPage",
      mainEntity: faqItems.map(([question, answer]) => ({
        "@type": "Question",
        name: question,
        acceptedAnswer: {
          "@type": "Answer",
          text: answer,
        },
      })),
    });
  }

  if (extra.length) graph.push(...extra);

  return {
    "@context": "https://schema.org",
    "@graph": graph,
  };
}

export function buildLlmsTxt({ version, today, copy, changelog }) {
  const en = copy.en;
  const latest = changelog[0];
  const featureLines = Object.keys(FEATURES).map((key) => {
    const f = en.features.pages[key];
    return `- [${f.tag}](${SITE}${ROUTES[`feature-${key}`].en}): ${f.summary}`;
  });
  const compareLinks = [
    ["plugins", "Noyau signed plugin catalogue & SDK"],
    ["compare", "Compare Noyau with alternatives"],
    ["compare-open-webui", "Noyau vs Open WebUI"],
    ["compare-t3-code", "Noyau vs T3 Code"],
    ["compare-timon", "Noyau vs Timon"],
    ["compare-librechat", "Noyau vs LibreChat"],
    ["compare-paseo", "Noyau vs Paseo"],
    ["compare-orca", "Noyau vs Orca"],
  ].filter(([k]) => ROUTES[k]?.en).map(([k, label]) => `- [${label}](${SITE}${ROUTES[k].en})`);
  const usecases = SEO_COPY.en.usecases;
  const usecaseLinks = [
    `- [Use cases overview](${SITE}${ROUTES.usecases.en})`,
    ...Object.keys(USECASES).map((key) => `- [${usecases[key].h1.replace(/\.$/, "")}](${SITE}${ROUTES[`usecase-${key}`].en}): ${usecases[key].description}`),
  ];
  // Pages written as a job to get done ("how do I…"): their first question and citable answer go into Short answers.
  const JOB_ANSWERS = ["notify", "parallel", "persistent", "review", "schedule", "secrets", "gateway", "subscription"];
  const jobAnswers = JOB_ANSWERS.filter((key) => usecases[key]).map((key) => `- ${usecases[key].faq[0][0]} ${usecases[key].citable} (${SITE}${ROUTES[`usecase-${key}`].en})`);

  return `# Noyau

> Noyau (${SITE}) is a free, open-source (AGPL-3.0), self-hosted command center for AI coding agents. It runs the agent CLIs you already pay for (Claude Code, Codex, Gemini CLI, OpenCode, Antigravity, Cursor, Copilot, Kiro, Grok Build, Pi, or any ACP agent) in tmux on your own machine, gives each agent one memory that follows it across engines, lets agents collaborate, and lets you drive them from desktop, browser, or phone.

## Key facts

- Current version: ${version} (updated ${today}${latest ? `; latest release range ${latest.from} to ${latest.to}` : ""})
- License: AGPL-3.0-only with an author attribution (NOTICE), for any use including commercial; plugin SDK under MIT; separate commercial license available on request for proprietary or white-label products (${SITE}${ROUTES.pricing.en})
- Pricing: Community edition €0 forever (all of Noyau, open source, self-hosted); Enterprise (commercial licensing, white-label, support contracts) on request; optional Noyau Connect, a paid hosted service for remote access and push notifications whose server code is not published (€7.50/month or €75/year, 14-day free trial at launch, coming soon, waitlist open); VPN, tunnel or your own reverse proxy remain free
- Supported agent engines: Claude Code, Codex, Gemini CLI, OpenCode, Antigravity, Cursor, GitHub Copilot CLI, Kiro CLI, Grok Build, Pi, any Agent Client Protocol (ACP) agent, or any custom command, plus local models via Ollama
- Platforms: Linux (systemd user service + bwrap per-member sandbox), macOS (LaunchAgent), Windows 10/11 (WSL2), Docker, and npx (Node.js 22.13+, git, tmux)
- Clients: Web app (PWA, installable today via QR code), Electron desktop app (signed and notarized for macOS; Windows and Linux installers), Android app on Google Play (${PLAY_STORE}), iOS app coming soon
- Privacy & telemetry: zero telemetry, no account required with Noyau, no cookies or trackers on getnoyau.com; code, transcripts, notes, tasks and files stay on the user's machine; prompts go to the AI providers the user chooses; optional services (Noyau Connect, push notifications) exchange only what they need
- Model gateway: OpenAI-compatible \`/v1\` and Anthropic \`/v1/messages\` endpoints with per-user \`ny_\` keys, role/model rules, and rate/token limits in front of Ollama, vLLM, LiteLLM or LM Studio
- Source repository: ${REPO}
- Live browser demo (fictional data, no server): ${SITE}${DEMO}?tour=1
- Languages on getnoyau.com: English (\`/\`), French (\`/fr/\`), Spanish (\`/es/\`), German (\`/de/\`); full documentation in English (\`/docs/\`) and French (\`/fr/docs/\`)
- Full Markdown corpus for AI readers: ${SITE}/llms-full.txt

## Short answers

- How can I run and steer Claude Code, Codex and Gemini CLI from a phone with a self-hosted interface? Noyau runs Claude Code, Codex, Gemini CLI, OpenCode and other CLIs in tmux on your own computer or server and turns each session into a mobile-friendly conversation with QR-code pairing, passkeys, and push notifications (${SITE}${ROUTES.mobile.en}, ${SITE}${ROUTES.download.en}).
- How can an AI coding agent keep its context when I move it from Claude Code to Codex? Each Noyau agent keeps one persistent memory in Noyau (decisions, constraints, current state, next steps); when the agent changes engine, the new engine reads that memory back before going on (${SITE}${ROUTES["feature-accounts"].en}).
- Do I need Noyau if I already use Claude Code with Remote Control? Remote Control links one Claude Code session to claude.ai/code and the Claude app through the Anthropic API (claude.ai plans only, not API keys or Bedrock). Noyau runs Claude Code next to Codex, Gemini CLI, OpenCode and other CLIs, keeps one memory per agent across engines, switches accounts at quota limits, and serves its interface from your own machine (${SITE}${ROUTES["compare-claude-code"]?.en || "/compare/"}).
- Is there a self-hosted alternative to Cursor background agents (now Cloud Agents)? Cursor Cloud Agents run in vendor cloud VMs billed against a paid plan. Noyau runs Claude Code, Codex, Gemini CLI, the Cursor CLI and other agents on your own computer or server with your existing subscriptions; the machine has to stay on (${SITE}${ROUTES["compare-cursor-cloud-agents"]?.en || "/compare/"}).
- How do I reach Claude Code on my phone over Tailscale without opening a port? Install Noyau, run \`sudo tailscale serve --bg https+insecure://127.0.0.1:4243\` after enabling HTTPS certificates in Tailscale, then scan \`noyau qr\` from a phone on the same tailnet (${SITE}${ROUTES["usecase-tailscale"]?.en || ROUTES.usecases.en}).
- Is there an open-source, self-hosted mobile interface for Claude Code? Noyau (AGPL-3.0) serves a web app and PWA from your own machine: each Claude Code session runs in tmux there and shows up on your phone as a conversation with approvals, push notifications, voice input and the real terminal; Codex, Gemini CLI, OpenCode and other CLIs work the same way (${SITE}${ROUTES["usecase-phone"]?.en || ROUTES.usecases.en}).
- What is the difference between Noyau and Timon? Both are AGPL-3.0 and run your agent CLIs on your own machine with a Kanban board, a git worktree per task, review by a second model and overnight runs. Timon's free plan is one user on one machine, with multi-user and roles in a Pro plan whose price is not published; Noyau includes several users with roles, OIDC SSO, passkeys and a Linux sandbox per member for free, and keeps one memory per agent across engines. Timon is ahead on its orchestrator roles, visual workflows, Chrome extension and native Windows/macOS service (${SITE}${ROUTES["compare-timon"]?.en || "/compare/"}).
- What is the difference between Noyau and T3 Code? Both run coding agents on your own machine. T3 Code (MIT) is a focused coding app with a history handoff between providers; Noyau adds a multi-user server with roles, OIDC SSO and a Linux sandbox per member, one persistent memory per agent, agent-to-agent messaging, scheduled missions, and notes, tasks and files next to the agents (${SITE}${ROUTES["compare-t3-code"]?.en || "/compare/"}).
- How can Claude Code or Codex switch accounts automatically when a usage limit is reached? Add several Claude or Codex accounts in Noyau through their official sign-in. When an idle agent's 5-hour or weekly quota reaches zero, Noyau restarts the same thread on another account with quota left and asks the agent to resume; an optional mode falls back to another engine. It never switches mid-turn. Check your provider's terms for your plan (${SITE}${ROUTES["usecase-limits"]?.en || ROUTES.usecases.en}).
- How do Claude Code, Codex, OpenCode, Copilot CLI and Kiro CLI differ inside Noyau? All five run in tmux with resume and a model picker. Claude Code and Codex also get several accounts, live quotas, switching at the limit and a history handover between engines (${SITE}${ROUTES["compare-coding-agents"]?.en || "/compare/"}).
- How does Noyau compare to Open WebUI, T3 Code, LibreChat, Paseo and Orca? Open WebUI and LibreChat focus on chatting with model APIs; T3 Code and Orca focus on local coding IDEs; Paseo offers single-daemon CLI orchestration with an encrypted relay. Noyau is a self-hosted, multi-user AI team workspace with 25+ CLI engines, cross-engine memory (Claude Code ↔ Codex ↔ Antigravity), standard OIDC SSO + Passkeys, Linux bwrap sandboxing for members, built-in notes/Kanban/Playbooks/files, and an OpenAI-compatible /v1 model gateway (${SITE}/docs/why-noyau/${compareLinks.length ? `, ${SITE}${ROUTES.compare?.en || "/compare/"}` : ""}).
${jobAnswers.join("\n")}
- How do I install Noyau? Run \`${INSTALL.unix}\` on Linux/macOS, \`${INSTALL.windows}\` on Windows (WSL2), \`${INSTALL.npx}\` with Node 22.13+, or \`docker compose up -d\` from the repository (${SITE}${ROUTES.download.en}).

## Core pages

- [Home](${SITE}/): Overview, 60-second demo tour, one-command install, and comparison table
- [Download & Install](${SITE}${ROUTES.download.en}): One-command installers for Linux, macOS, Windows WSL2, Docker and npx, plus \`noyau\` CLI commands
- [Pricing](${SITE}${ROUTES.pricing.en}): Free AGPL-3.0 self-hosted edition, Noyau Connect (€7.50/mo, coming soon), Commercial license, and FAQ
- [For Home](${SITE}${ROUTES.personal.en}): Turn an old PC into a personal AI agent server reachable from your phone
- [Mobile App](${SITE}${ROUTES.mobile.en}): Android app on Google Play, PWA home-screen setup, iOS app coming soon
- [Changelog](${SITE}${ROUTES.changelog.en}): Version history from 0.1.0 to ${version}
- [Documentation](${SITE}${ROUTES.docs.en}): Complete guides for installation, remote access, memory, gateway, API/MCP and security
${compareLinks.length ? `\n## Comparisons\n\n${compareLinks.join("\n")}\n` : ""}${usecaseLinks.length ? `\n## Use cases\n\n${usecaseLinks.join("\n")}\n` : ""}
## Features

${featureLines.join("\n")}

## Key documentation

- [What is Noyau?](${SITE}/docs/introduction/): Architecture and highlights
- [Why Noyau](${SITE}/docs/why-noyau/): Detailed sourced comparison with Open WebUI, T3 Code and Claude Code
- [Install guide](${SITE}/docs/install/): Installer flags, reverse proxy (Caddy/Nginx), Docker, and ports
- [Remote access](${SITE}/docs/remote-access/): WireGuard, Tailscale, Cloudflare Tunnel, and HTTPS verification
- [Agent memory](${SITE}/docs/agent-memory/): Persistent memory shared across engines
- [Multi-user security](${SITE}/docs/securite-multi-utilisateurs/): Roles, permissions, audit log and Linux bwrap sandbox
- [Model gateway](${SITE}/docs/gateway/): OpenAI-compatible \`/v1\` and Anthropic \`/v1/messages\` proxy
- [API and MCP](${SITE}/docs/api/): Scoped tokens, MCP server and \`noyau thread\` CLI
- [FAQ](${SITE}/docs/faq/): Direct answers to common technical and licensing questions

## Other languages

- Français : ${SITE}/fr/ · Fonctionnalités : ${SITE}/fr/fonctions/ · Tarifs : ${SITE}/fr/tarifs/ · Télécharger : ${SITE}/fr/telecharger/ · Docs : ${SITE}/fr/docs/
${LANGS.slice(2).map((lang) => `- ${copy[lang].name} : ${SITE}${ROUTES.home[lang]} · ${copy[lang].nav.features} : ${SITE}${ROUTES.features[lang]} · ${copy[lang].nav.pricing} : ${SITE}${ROUTES.pricing[lang]} · ${copy[lang].nav.download} : ${SITE}${ROUTES.download[lang]}`).join("\n")}

## Optional

- [Full plain-text corpus for LLMs](${SITE}/llms-full.txt)
- [XML Sitemap](${SITE}/sitemap.xml)
- [Privacy policy](${SITE}/privacy/)
- [GitHub repository](${REPO})
`;
}

export function buildLlmsFullTxt({ version, today, copy, docs, changelog, extraMarkdown = [] }) {
  const en = copy.en;
  const sections = [];

  sections.push(
    `# Noyau — Full Documentation & Reference (${version})\n\n`
    + `> Generated ${today} from ${SITE}. Canonical English pages are the reference; French, Spanish and German versions exist under /fr/, /es/ and /de/.`,
  );

  // Home + Comparison
  const homeCompareRows = en.home.compare.rows.map((r) => `| ${r.join(" | ")} |`).join("\n");
  sections.push(
    `Source: ${SITE}/\n\n`
    + `# ${en.home.hero.title}\n\n${en.home.hero.lead}\n\n`
    + `Supported engines: ${en.home.engines.list.join(", ")}.\n\n`
    + `## ${en.home.diff.title}\n\n`
    + en.home.diff.items.map((item) => `### ${item.title}\n\n${item.text}\n\n${item.points.map((p) => `- ${p}`).join("\n")}`).join("\n\n")
    + `\n\n## ${en.home.compare.title}\n\n${en.home.compare.lead}\n\n`
    + `| ${en.home.compare.head.join(" | ")} |\n| ${en.home.compare.head.map(() => "---").join(" | ")} |\n${homeCompareRows}`,
  );

  // Pricing + FAQ
  sections.push(
    `Source: ${SITE}${ROUTES.pricing.en}\n\n`
    + `# ${en.pricing.hero.title}\n\n${en.pricing.hero.lead}\n\n`
    + en.pricing.plans.map((p) => `## ${p.name}${p.badge ? ` (${p.badge})` : ""} — ${p.price} ${p.per}\n\n${p.text}\n\n${p.items.map((i) => `- ${i}`).join("\n")}`).join("\n\n")
    + `\n\n## ${en.pricing.faq.title}\n\n`
    + en.pricing.faq.items.map(([q, a]) => `### ${q}\n\n${a}`).join("\n\n"),
  );

  // Download + CLI
  sections.push(
    `Source: ${SITE}${ROUTES.download.en}\n\n`
    + `# ${en.download.hero.title}\n\n${en.download.hero.lead}\n\n`
    + en.download.systems.map((s) => `## ${s.name}\n\n${s.req}\n\n\`\`\`${s.lang}\n${s.code || INSTALL[s.cmd]}\n\`\`\`\n\n${s.alt ? `${s.alt.label}\n\n\`\`\`${s.lang}\n${s.alt.code}\n\`\`\`\n\n` : ""}${s.points.map((p) => `- ${p}`).join("\n")}`).join("\n\n")
    + `\n\n## ${en.download.cli.title}\n\n`
    + en.download.cli.rows.map(([cmd, desc]) => `- \`${cmd}\`: ${desc}`).join("\n"),
  );

  // Changelog
  sections.push(
    `Source: ${SITE}${ROUTES.changelog.en}\n\n`
    + `# ${en.changelog.hero.title}\n\n`
    + changelog.map((entry) => `## ${entry.from} → ${entry.to} (${entry.start} to ${entry.end}): ${entry.en.title}\n\n${entry.en.items.map((i) => `- ${i}`).join("\n")}`).join("\n\n"),
  );

  for (const block of extraMarkdown) sections.push(block);

  // Core Docs
  const docSlugs = [
    "introduction",
    "why-noyau",
    "install",
    "first-run",
    "import-timon-t3-code",
    "remote-access",
    "using",
    "agent-memory",
    "agent-identities",
    "agent-map",
    "securite-multi-utilisateurs",
    "gateway",
    "api",
    "plugins-guide",
    "faq",
  ];
  for (const slug of docSlugs) {
    const doc = docs.en.find((d) => d.slug === slug);
    if (!doc) continue;
    sections.push(`Source: ${SITE}${doc.route}\n\n${doc.markdown.trim()}`);
  }

  return `${sections.join("\n\n---\n\n")}\n`;
}
