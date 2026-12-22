// SPDX-License-Identifier: AGPL-3.0-only
// The shell's objects are stand-ins here: nothing can shut anything down.
import test from "node:test";
import assert from "node:assert/strict";
import { isPowerShortcut } from "./wayland/power-shortcuts.js";
import { powerChoice } from "./wayland/extension/noyau-screen@getnoyau/power.js";

const [OPENED, CLOSED, FADED_OUT] = [0, 1, 4];
const search = (terms, ids, more = {}) => ({ visible: true, searchController: { _searchResults: { _terms: terms, _startingSearch: false, _results: { applications: ids }, _providers: [{ id: "applications", searchInProgress: false }, { id: "org.gnome.Software.desktop", searchInProgress: true }], ...more } } });
const quickSettings = (isOpen, isPowerOpen) => ({ statusArea: { quickSettings: { menu: { isOpen }, _system: { _systemItem: { menu: { isOpen: isPowerOpen } } } } } });
const shell = (more = {}) => ({ modalCount: 0, endSessionDialog: { state: CLOSED }, panel: quickSettings(false, false), overview: { visible: false }, ...more });

test("nothing of the shell is open: no choice, even with parts that cannot be read", () => {
  assert.equal(powerChoice(shell()), false);
  assert.equal(powerChoice({ modalCount: 0 }), false);
});

test("the end of session dialog counts until it is gone", () => {
  for (const state of [OPENED, 2, 3, FADED_OUT]) assert.equal(powerChoice(shell({ modalCount: 1, endSessionDialog: { state } })), true, String(state));
  assert.throws(() => powerChoice({ modalCount: 1 }), /end of session/);
});

test("quick settings count once their power menu is open", () => {
  assert.equal(powerChoice(shell({ panel: quickSettings(true, false) })), false);
  assert.equal(powerChoice(shell({ panel: quickSettings(true, true) })), true);
  assert.throws(() => powerChoice(shell({ panel: { statusArea: { quickSettings: { menu: { isOpen: true } } } } })), /power menu/);
});

test("the search counts for power off, restart and log out, not for sleep, lock and switch user", () => {
  for (const id of ["power-off", "restart", "logout"]) assert.equal(powerChoice(shell({ overview: search(["x"], ["a.desktop", id]) })), true, id);
  assert.equal(powerChoice(shell({ overview: search(["x"], ["a.desktop", "suspend", "lock-screen", "switch-user"]) })), false);
  assert.equal(powerChoice(shell({ overview: search([], ["power-off"]) })), false, "no words any more");
  assert.equal(powerChoice(shell({ overview: { ...search(["x"], ["logout"]), visible: false } })), false, "the overview is closed");
});

test("a search still running is not known yet; what cannot be read is an error", () => {
  assert.equal(powerChoice(shell({ overview: search(["x"], [], { _startingSearch: true }) })), null);
  assert.equal(powerChoice(shell({ overview: search(["x"], [], { _providers: [{ id: "applications", searchInProgress: true }] }) })), null);
  for (const broken of [{ _terms: undefined }, { _startingSearch: undefined }, { _providers: [] }, { _results: {} }]) assert.throws(() => powerChoice(shell({ overview: search(["x"], [], broken) })), /Cannot read/, Object.keys(broken)[0]);
  assert.throws(() => powerChoice(shell({ overview: { visible: true } })), /Cannot read/);
});

const LISTED = `org.gnome.settings-daemon.plugins.media-keys logout ['<Control><Alt>Delete', '<Super><Shift>e']
org.gnome.settings-daemon.plugins.media-keys power ['']
org.gnome.settings-daemon.plugins.media-keys power-static ['XF86PowerOff']
org.gnome.settings-daemon.plugins.media-keys reboot ['<Primary>F12']
org.gnome.settings-daemon.plugins.media-keys shutdown ['<Super>Page_Up']
org.gnome.settings-daemon.plugins.media-keys screensaver ['<Super>l']
org.gnome.settings-daemon.plugins.media-keys email @as []
`;

test("the person's shortcuts to shut down, restart or log out, as GNOME lists them", () => {
  for (const chord of ["Ctrl+Alt+Del", "Alt+Control+Delete", "Super+Shift+E", "Shift+Meta+e", "Control+F12", "Meta+PageUp"]) assert.equal(isPowerShortcut(chord, LISTED), true, chord);
  for (const chord of ["Enter", "Delete", "a", "Control+Delete", "Meta+l", "Meta+e", "Control+F11", "Meta+PageDown"]) assert.equal(isPowerShortcut(chord, LISTED), false, chord);
  // A key name this file does not know: any key with the same modifiers counts.
  const odd = LISTED.replace("<Primary>F12", "<Control>semicolon");
  assert.equal(isPowerShortcut("Control+;", odd), true);
  assert.equal(isPowerShortcut(";", odd), false);
  assert.equal(isPowerShortcut("Control+Alt+Delete", ""), false);
});
