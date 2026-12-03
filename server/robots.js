// SPDX-License-Identifier: AGPL-3.0-only
// robots.txt rules for a user agent: longest matching rule wins, Allow wins a tie, « $ » anchors the end.
export function robotsAllows(text, pathname, userAgent = "NoyauPluginReader") {
  const agent = userAgent.toLowerCase();
  const groups = []; let group = null; let hadRules = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, "").trim(); if (!line) continue;
    const at = line.indexOf(":"); if (at < 0) continue;
    const key = line.slice(0, at).trim().toLowerCase(), value = line.slice(at + 1).trim();
    if (key === "user-agent") { if (!group || hadRules) { group = { agents: [], rules: [] }; groups.push(group); hadRules = false; } group.agents.push(value.toLowerCase()); }
    else if (group && (key === "allow" || key === "disallow")) { hadRules = true; if (value) group.rules.push({ allow: key === "allow", pattern: value }); }
  }
  const matches = groups.filter((g) => g.agents.some((a) => a === "*" || a !== "" && agent.includes(a)));
  const specific = matches.filter((g) => g.agents.some((a) => a !== "*" && agent.includes(a)));
  const rules = (specific.length ? specific : matches).flatMap((g) => g.rules).filter((r) => { const exactEnd = r.pattern.endsWith("$"); const rule = exactEnd ? r.pattern.slice(0, -1) : r.pattern; const pattern = rule.split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*"); return new RegExp(`^${pattern}${exactEnd ? "$" : ""}`).test(pathname); }).sort((a, b) => b.pattern.replace(/\*/g, "").length - a.pattern.replace(/\*/g, "").length || Number(b.allow) - Number(a.allow));
  return rules[0]?.allow ?? true;
}
