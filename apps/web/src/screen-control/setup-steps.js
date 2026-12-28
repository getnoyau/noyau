// SPDX-License-Identifier: AGPL-3.0-only
// What the guided set-up of computer control still asks, in order. Pure: the window and the card only show it.

export const OPTIONAL_STEPS = ["input", "all-agents"];

// The one thing still missing before an agent can use the screen, from the helper's status (macOS). null: ready.
export function needOfHelper(helper) {
  if (!helper) return null;
  if (helper.service?.reason) return "service";
  if (!helper.installed || helper.problem || helper.job?.state === "running") return "helper";
  if (!helper.permissions?.screen) return "screen-recording";
  return helper.permissions.accessibility ? null : "accessibility";
}

/** -> [{ id, isDone, isOptional }]. helper: null on a computer that needs none (Linux, Windows). */
export function setupSteps({ computer, helper, skipped = [], isChecked = false }) {
  const steps = [];
  const add = (id, isDone) => steps.push({ id, isDone, isOptional: OPTIONAL_STEPS.includes(id) });
  if (helper) {
    const permissions = helper.installed && !helper.problem && helper.permissions ? helper.permissions : {};
    if (helper.service?.reason) add("service", false);
    add("helper", helper.installed && !helper.problem && helper.job?.state !== "running");
    add("screen-recording", Boolean(permissions.screen));
    add("accessibility", Boolean(permissions.accessibility));
    add("input", Boolean(permissions.input) || skipped.includes("input"));
  } else if (!computer?.available) add("unavailable", false);
  add("switch", Boolean(computer?.enabled));
  add("all-agents", Boolean(computer?.allAgents) || skipped.includes("all-agents"));
  add("check", isChecked);
  return steps;
}

export const currentStep = (steps) => steps.find((step) => !step.isDone) || null;

// The sentence of each missing thing, the same in the card, the popup, the conversation and the window.
export const NEED_KEYS = {
  service: "computerSetup.missing.service",
  helper: "computerSetup.missing.helper",
  "screen-recording": "computerSetup.missing.screenRecording",
  accessibility: "computerSetup.missing.accessibility",
  unavailable: "computerSetup.missing.unavailable",
};

const UNAVAILABLE_KEYS = {
  macos: "computerSetup.unavailable.macos",
  "macos-old": "computerSetup.unavailable.macosOld",
  "macos-helper": "computerSetup.missing.helper",
  windows: "computerSetup.unavailable.windows",
  "no-display": "computerSetup.unavailable.noDisplay",
  "wayland-consent": "computerSetup.unavailable.waylandConsent",
  "wayland-deps": "computerSetup.unavailable.waylandDeps",
  "wayland-extension": "computerSetup.unavailable.waylandExtension",
  "wayland-extension-silent": "computerSetup.unavailable.waylandExtensionSilent",
  "wayland-gnome-only": "computerSetup.unavailable.waylandGnome",
  wayland: "computerSetup.unavailable.waylandX11",
  "wsl-interop": "computerSetup.unavailable.wslInterop",
};
export const unavailableKey = (reason) => UNAVAILABLE_KEYS[reason] || "computerSetup.unavailable.other";
// The command a server message names (the installer of the GNOME extension) is kept in the translated sentence.
export const commandIn = (message) => /\b(?:bash|sudo|noyau) "?[^:]*?(?:\.sh"?|doctor)/.exec(message || "")?.[0] || "";

const ERROR_KEYS = {
  "screen-helper-needs-tools": "computerSetup.error.needsTools",
  "screen-helper-build-failed": "computerSetup.error.build",
  "screen-helper-install-failed": "computerSetup.error.install",
  "screen-helper-remove-failed": "computerSetup.error.remove",
  "screen-helper-busy": "computerSetup.error.busy",
  "screen-helper-no-signed-build": "computerSetup.error.noSignedBuild",
  "screen-helper-signed-refused": "computerSetup.error.signedRefused",
  "screen-helper-capture-failed": "computerSetup.error.capture",
  "screen-service-unrepairable": "computerSetup.error.service",
};
// A server answer in the reader's language: by its code, else one plain sentence.
export const errorKey = (failure) => ERROR_KEYS[failure?.body?.code || failure?.code] || "computerSetup.error.generic";
