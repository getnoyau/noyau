// SPDX-License-Identifier: AGPL-3.0-only
// Screen driver for Linux under X11. See drivers.js for the interface every driver follows.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { KeyMap, keysymsOf } from "./keys.js";
import { X11Client, displayNumber } from "./x11-client.js";

const run = promisify(execFile);
const BUTTONS = { left: 1, middle: 2, right: 3 };
const WHEEL = { up: 4, down: 5 };
const LOCK_CHECK_TIMEOUT_MS = 1500;
// An application needs a moment to learn a key that was just given a new character.
const KEYMAP_SETTLE_MS = 60;

const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

// GNOME and KDE both answer on the session bus; unknown means unlocked, the user still sees every action.
async function isSessionLocked(env) {
  for (const [name, objectPath] of [["org.gnome.ScreenSaver", "/org/gnome/ScreenSaver"], ["org.freedesktop.ScreenSaver", "/org/freedesktop/ScreenSaver"]]) {
    const reply = await run("gdbus", ["call", "--session", "--dest", name, "--object-path", objectPath, "--method", `${name}.GetActive`], { env, timeout: LOCK_CHECK_TIMEOUT_MS }).catch(() => null);
    if (reply) return /true/.test(reply.stdout);
  }
  return false;
}

export function linuxX11Driver({ env = process.env } = {}) {
  const display = env.DISPLAY || ":0";
  let client = null;
  let connecting = null;
  let onPhysicalInput = null;
  const heldKeys = new Set();
  const heldButtons = new Set();

  async function connected() {
    if (client && !client.isClosed) return client;
    connecting ||= X11Client.connect({ display, env }).then(async (next) => {
      await next.watchPhysicalInput((kind) => onPhysicalInput?.(kind));
      client = next;
      return next;
    }).finally(() => { connecting = null; });
    return connecting;
  }

  function key(x11, keycode, isDown) {
    x11.fakeInput(isDown ? "keyPress" : "keyRelease", keycode);
    if (isDown) heldKeys.add(keycode);
    else heldKeys.delete(keycode);
  }

  async function strike(x11, { keycode, holds }) {
    try {
      for (const hold of holds) key(x11, hold, true);
      key(x11, keycode, true);
    } finally {
      key(x11, keycode, false);
      for (const hold of [...holds].reverse()) key(x11, hold, false);
    }
    await x11.sync();
  }

  const keyMap = async (x11) => new KeyMap(await x11.keyboardMapping(), (await x11.pointer()).mask);

  return {
    id: "linux-x11",

    async open(listener) {
      onPhysicalInput = listener;
      await connected();
    },

    async size() {
      return (await connected()).geometry();
    },

    isLocked: () => isSessionLocked(env),

    async capture(region) {
      const x11 = await connected();
      const { widthPx, heightPx } = await x11.geometry();
      const area = region || { x: 0, y: 0, width: widthPx, height: heightPx };
      return { data: await x11.image(area), widthPx: area.width, heightPx: area.height };
    },

    async pointer() {
      const { x, y } = await (await connected()).pointer();
      return { x, y };
    },

    async move({ x, y }) {
      const x11 = await connected();
      x11.fakeInput("motion", 0, { x, y });
      await x11.sync();
    },

    async button(name, isDown) {
      const x11 = await connected();
      x11.fakeInput(isDown ? "buttonPress" : "buttonRelease", BUTTONS[name]);
      if (isDown) heldButtons.add(name);
      else heldButtons.delete(name);
      await x11.sync();
    },

    async wheel(direction) {
      const x11 = await connected();
      x11.fakeInput("buttonPress", WHEEL[direction]);
      x11.fakeInput("buttonRelease", WHEEL[direction]);
      await x11.sync();
    },

    async press(combo) {
      const x11 = await connected();
      await strike(x11, (await keyMap(x11)).comboOf(combo));
    },

    // beforeEach throws to stop between two characters (the user took the screen back).
    async type(text, beforeEach) {
      const x11 = await connected();
      const map = await keyMap(x11);
      const spare = map.spareKeycode();
      try {
        for (const char of text) {
          await beforeEach();
          let stroke = map.strokeOf(char);
          if (!stroke?.keycode) {
            if (!spare) throw Object.assign(new Error(`This keyboard cannot type "${char}".`), { statusCode: 400 });
            const keysym = keysymsOf(char).at(-1);
            x11.setKeycode(spare, [keysym, keysym]);
            await x11.sync();
            await pause(KEYMAP_SETTLE_MS);
            stroke = { keycode: spare, holds: [] };
          }
          await strike(x11, stroke);
          if (stroke.keycode === spare) await pause(KEYMAP_SETTLE_MS);
        }
      } finally {
        if (spare && !x11.isClosed) x11.setKeycode(spare, [0, 0]);
      }
    },

    // Nothing stays pressed once the agent stops, whatever it was doing.
    async releaseAll() {
      if (!client || client.isClosed) return;
      for (const keycode of heldKeys) client.fakeInput("keyRelease", keycode);
      for (const name of heldButtons) client.fakeInput("buttonRelease", BUTTONS[name]);
      heldKeys.clear();
      heldButtons.clear();
      await client.sync();
    },

    close() {
      onPhysicalInput = null;
      client?.close();
      client = null;
    },
  };
}

export const hasX11Display = (env = process.env) => displayNumber(env.DISPLAY || ":0") !== null;
