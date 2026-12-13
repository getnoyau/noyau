// SPDX-License-Identifier: AGPL-3.0-only
// Admin center texts. tr is injected: node --test does not load en.json.
import { trEnglish as fill } from "./i18n.js";

export function formatBytes(bytes, locale = "fr-FR", tr = fill) {
  const value = Number(bytes) || 0;
  // Keys carrying the number: "Go" alone also means the go / no-go decision in English.
  const units = [(n) => tr("common.b", n), (n) => tr("common.kb", n), (n) => tr("common.mb", n), (n) => tr("common.gb", n), (n) => tr("admin.tb", n)];
  let index = 0;
  let size = value;
  while (size >= 1024 && index < units.length - 1) { size /= 1024; index += 1; }
  const digits = index === 0 || size >= 10 ? 0 : 1;
  return units[index](new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(size));
}

// The server stores generic device names in English ("Browser · Linux"); older sessions kept French ones.
const GENERIC_DEVICES = [[/^(Browser|Navigateur)\b/, "api.browser"], [/^(Unknown|Inconnu)\b/, "common.unknown"], [/^(Noyau app|App Noyau)\b/, "api.noyauApp"]];
export function deviceLabel(device, tr = fill) {
  const text = String(device || "");
  for (const [pattern, key] of GENERIC_DEVICES) if (pattern.test(text)) return text.replace(pattern, tr(key));
  return text;
}

export function inviteLink(origin, code) {
  return `${origin}/?invite=${encodeURIComponent(code)}`;
}

export function userStatus(user) {
  if (user.disabled) return "disabled";
  if (user.pending) return "pending";
  if (user.invitation?.kind === "reset") return "reset";
  if (user.invitation) return "invited";
  if (!user.hasPassword && !user.primary) return "no-password";
  return "active";
}

export function shareKindLabel(kind, tr = fill) {
  return { project: tr("common.project"), agent: tr("common.agent"), "todo-folder": tr("admin.todoFolder"), "files-folder": tr("admin.filesFolder"), note: tr("common.note"), notebook: tr("common.notebook") }[kind] || kind;
}

export function auditPhrase(entry, nameOf, tr = fill) {
  const actor = nameOf(entry.actorId);
  const target = nameOf(entry.targetId);
  const details = entry.details || {};
  switch (entry.action) {
    case "user.create": return tr("admin.createdAccount", actor, details.name || target);
    case "user.invite": return tr("admin.invited", actor, target);
    case "user.invite-cancel": return tr("admin.cancelledSInvitation", actor, target);
    case "user.invite-accept": return tr("admin.acceptedTheirInvitation", actor);
    case "oidc.link": return tr("admin.linkedSSso", actor, target);
    case "oidc.dismiss": return tr("admin.dismissedSSso", actor, target);
    case "user.role": return details.to === "admin" ? tr("admin.madeAdmin", actor, target) : tr("admin.removedSAdminRole", actor, target);
    case "user.disable": return tr("admin.disabled", actor, target);
    case "user.enable": return tr("admin.reEnabled", actor, target);
    case "user.rename": return tr("admin.renamed", actor, details.from || target, details.to || target);
    case "user.remove": return tr("admin.deletedAccount", actor, details.name || target);
    case "user.password-reset": return tr("admin.changedSPassword", actor, target);
    case "user.avatar-set": return tr("admin.changedSPhoto", actor, target);
    case "user.avatar-remove": return tr("admin.removedSPhoto", actor, target);
    case "user.password-clear": return tr("admin.removedSPassword", actor, target);
    case "user.approve": return tr("admin.approvedSSignUp", actor, target);
    case "user.reset-link": return tr("admin.createdResetLink", actor, target);
    case "user.password-reset-done": return tr("admin.choseNewPassword", actor);
    case "user.sign-out": return entry.actorId === entry.targetId ? tr("admin.signedOutTheirOtherDevices", actor) : tr("admin.signedOutEveryDevice", actor, target);
    case "session.revoke": return tr("admin.closedSession", actor, target);
    case "user.email": return tr("admin.changedSEmail", actor, target);
    case "user.limits": return tr("admin.changedSLimits", actor, target);
    case "user.grants": return tr("admin.changedSRights", actor, target);
    case "user.signup": return tr("admin.createdTheirAccount", actor);
    case "user.signup-request": return tr("admin.requestedAccount", actor);
    case "instance.setup": return tr("admin.setUpNoyau", actor);
    case "storage.cleanup": return tr("admin.ranStorageCleanup", actor);
    case "engine.enabled": return tr("admin.turnedEngine", actor, details.engine || "?");
    case "engine.disabled": return tr("admin.turnedOffEngine", actor, details.engine || "?");
    case "ollama.configured": return tr("admin.setOllamaAddress", actor);
    case "ollama.pull": return tr("admin.startedDownloading", actor, details.model || "?");
    case "ollama.removed": return tr("admin.deletedModel", actor, details.model || "?");
    case "instance.auth-settings": return tr("admin.changedSignRules", actor);
    case "instance.member-access": return tr("admin.changedMembersEngineAccess", actor);
    case "update.start": return tr("admin.startedUpdateNoyau", actor, details.to || "?");
    case "update.done": return tr("admin.noyauUpdated", details.from || "?", details.to || "?");
    case "update.failed": return tr("admin.updateNoyauFailedNothingChanged", details.to || "?");
    case "update.rollback": return details.rolledBack === false ? tr("admin.updateNoyauFailedRollbackImpossible", details.to || "?", details.from || "?") : tr("admin.updateNoyauFailedRolledBack", details.to || "?", details.from || "?");
    case "update.settings": return tr("admin.changedUpdateCheckSettings", actor);
    case "share.revoke": return tr("admin.removedShare", actor, entry.targetId === "*" ? tr("admin.everyone") : target);
    default: return `${actor} · ${entry.action}`;
  }
}
