// SPDX-License-Identifier: AGPL-3.0-only
// A shared localStorage release marker can be updated by another tab while this
// WebView still runs an old JS bundle. Compare the executing bundle as well.
// runningEntry = serverEntry : la page exécute déjà ce build (ouverte après la mise à jour), rien à recharger.
export function clientUpdateDecision({ runningVersion, serverVersion, serverRelease, knownRelease, lastAttempt, runningEntry, serverEntry }) {
  if (runningEntry && serverEntry && runningEntry === serverEntry) return { reload: false, current: true, attempt: '', runningOutdated: false };
  const releaseChanged = Boolean(knownRelease && serverRelease && knownRelease !== serverRelease);
  // A shell served from the offline cache can run an older build even when the stored release already matches the server.
  const entryOutdated = Boolean(runningEntry && serverEntry);
  const runningOutdated = Boolean(runningVersion && serverVersion && runningVersion !== serverVersion) || entryOutdated;
  const attempt = `${runningEntry || runningVersion || ''}->${serverRelease || serverVersion || ''}`;
  return { reload: releaseChanged || runningOutdated && lastAttempt !== attempt, attempt, runningOutdated };
}

const TEXT_INPUT = /^(?:text|search|email|url|tel|number|password|date|time|datetime-local|month|week)?$/i;

// "Safe to reload" = nothing typed would be lost: no text in the focused field, a textarea or an editor.
// An empty focused field (autofocused login, search) holds nothing.
export function editingDraft(doc = globalThis.document) {
  if (!doc) return false;
  const active = doc.activeElement;
  if (active && active !== doc.body) {
    const tag = active.tagName;
    if (active.isContentEditable && String(active.textContent || '').trim()) return true;
    if (tag === 'INPUT' && TEXT_INPUT.test(active.getAttribute('type') || '') && String(active.value || '')) return true;
  }
  for (const field of doc.querySelectorAll('textarea')) if (String(field.value || '').trim()) return true;
  for (const editor of doc.querySelectorAll('[contenteditable="true"],[contenteditable=""]')) if (String(editor.textContent || '').trim()) return true;
  return false;
}

// Visible page: an update waits for the user (banner), except right after a reconnection when nothing is being typed.
export function reloadNow({ visible, forced = false, reconnected = false, editing = false }) {
  if (forced || !visible) return true;
  return reconnected && !editing;
}
