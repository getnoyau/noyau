// SPDX-License-Identifier: AGPL-3.0-only
const DEFAULT_NOTIFY = { codex: true, claude: true, antigravity: false };

export class QuotaNotifier {
  constructor({
    push,
    providerState,
    profileService,
    now = () => Date.now(),
    interval = 30_000,
  }) {
    this.push = push;
    this.providerState = providerState;
    this.profileService = profileService;
    this.now = now;
    this.interval = interval;
    this.timer = null;
    this.tracked = new Map();
  }

  start() {
    if (this.timer) return;
    this.check().catch(() => {});
    this.timer = setInterval(() => this.check().catch(() => {}), this.interval);
    this.timer.unref();
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  extractWindows(provider, quota) {
    if (!quota) return [];
    if (provider === "claude") {
      if (quota.source === "usage-poll-throttled") return [];
      const list = [];
      if (quota.fiveHour && Number.isFinite(quota.fiveHour.remainingPercent)) {
        list.push({ label: "5 h", remainingPercent: quota.fiveHour.remainingPercent, resetsAt: quota.fiveHour.resetsAt });
      }
      if (quota.sevenDay && Number.isFinite(quota.sevenDay.remainingPercent)) {
        list.push({ label: "7 j", remainingPercent: quota.sevenDay.remainingPercent, resetsAt: quota.sevenDay.resetsAt });
      }
      return list;
    }
    if (Array.isArray(quota.windows)) {
      return quota.windows.filter((w) => Number.isFinite(w.remainingPercent)).map((w) => ({
        label: w.label || (w.windowMinutes >= 8640 ? "7 j" : "5 h"),
        remainingPercent: w.remainingPercent,
        resetsAt: w.resetsAt,
      }));
    }
    return [];
  }

  async check() {
    const currentTime = this.now();
    const providers = ["codex", "claude", "antigravity"];
    const resetsToNotify = [];

    for (const provider of providers) {
      const quota = this.providerState.get(provider);
      const windows = this.extractWindows(provider, quota);

      for (const win of windows) {
        const key = `${provider}:${win.label}`;
        const previous = this.tracked.get(key);
        const hasFutureReset = win.resetsAt && new Date(win.resetsAt).getTime() > currentTime;
        const isLow = win.remainingPercent < 90;

        if (isLow && hasFutureReset) {
          if (!previous || previous.resetsAt !== win.resetsAt) {
            this.tracked.set(key, {
              provider,
              label: win.label,
              resetsAt: win.resetsAt,
              wasLow: true,
              notified: false,
            });
          }
        } else if (previous && previous.wasLow && !previous.notified) {
          const resetTimeReached = previous.resetsAt && currentTime >= new Date(previous.resetsAt).getTime();
          const renewed = win.remainingPercent >= 95 && (!win.resetsAt || win.resetsAt !== previous.resetsAt);

          if (resetTimeReached || renewed) {
            previous.notified = true;
            resetsToNotify.push({ provider, label: previous.label });
          }
        }
      }
    }

    if (!resetsToNotify.length) return 0;

    let sentTotal = 0;
    for (const reset of resetsToNotify) {
      const providerLabel = reset.provider === "claude" ? "Claude" : reset.provider === "codex" ? "Codex" : "Antigravity";
      const windowText = reset.label || "5 h";
      sentTotal += await this.sendToProfiles(reset.provider, (profile) => ({
        title: `${providerLabel} · Quota reset`,
        body: `The ${windowText} quota has reset and is ready to use.`,
        tag: `quota-reset-${reset.provider}-${windowText.replace(/\s+/g, "")}`,
        url: `/?view=dashboard&profile=${encodeURIComponent(profile.id)}`,
      }));
    }

    return sentTotal;
  }

  // A Claude account was granted limit resets (claimed in Claude Code with /rate-limit-options).
  notifyLimitResets({ name, left }) {
    const plural = left > 1 ? "s" : "";
    return this.sendToProfiles("claude", (profile) => ({
      title: "Claude · Limit reset granted",
      body: `${left} reset${plural} available for ${name}`,
      tag: `limit-resets-${name}`,
      url: `/?view=dashboard&profile=${encodeURIComponent(profile.id)}`,
    }));
  }

  async sendToProfiles(provider, message) {
    let sentTotal = 0;
    for (const profile of this.profileService.list()) {
      const notifySettings = profile.quotaResetNotify || DEFAULT_NOTIFY;
      if (!notifySettings[provider]) continue;
      try {
        sentTotal += Number(await this.push.send(message(profile), profile.id) || 0);
      } catch (error) {
        console.error(`Erreur notification quota ${provider} (${profile.name}): ${error.message}`);
      }
    }
    return sentTotal;
  }
}
