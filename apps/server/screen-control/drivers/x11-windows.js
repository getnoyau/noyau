// SPDX-License-Identifier: AGPL-3.0-only
// The open windows of an X11 screen, through the window manager's lists (EWMH), or the window tree when there is none.
import { isPowerDialog } from "../power-choices.js";
import { pad4 } from "./x11-client.js";

const REQUEST = { getAttributes: 3, configure: 12, getGeometry: 14, queryTree: 15, internAtom: 16, getProperty: 20, sendEvent: 25, translate: 40, setFocus: 42, getFocus: 43 };
const CLIENT_MESSAGE = 33;
const MANAGER_EVENTS = 0x180000;
const FROM_A_TOOL = 2;
const VIEWABLE = 2;
const STACK_MODE = 0x40;
const FOCUS_POINTER_ROOT = 1;
const MAX_PROPERTY_WORDS = 1024;
const ALL_DESKTOPS = 0xffffffff;
const MAX_WINDOWS = 200;
const MAX_FRAME_DEPTH = 8;
const MAX_TITLE_CHARS = 200;

const words = (...values) => {
  const body = Buffer.alloc(values.length * 4);
  values.forEach((value, index) => body.writeUInt32LE(value >>> 0, index * 4));
  return body;
};

const programOf = (className) => className.toString("latin1").split("\0")[1] || "";

export class X11Windows {
  // ownPid(): the process of Noyau's own banner, which is no window of the screen's.
  constructor(client, { ownPid = () => 0 } = {}) {
    this.ownPid = ownPid;
    this.client = client;
    this.atoms = new Map();
  }

  async atom(name) {
    if (this.atoms.has(name)) return this.atoms.get(name);
    const text = Buffer.from(name);
    const body = Buffer.alloc(4 + text.length + pad4(text.length));
    body.writeUInt16LE(text.length, 0);
    text.copy(body, 4);
    const atom = (await this.client.request(REQUEST.internAtom, 0, body)).readUInt32LE(8);
    this.atoms.set(name, atom);
    return atom;
  }

  // The raw value of a window property, empty when the window does not have it.
  async property(windowId, name) {
    const reply = await this.client.request(REQUEST.getProperty, 0, words(windowId, await this.atom(name), 0, 0, MAX_PROPERTY_WORDS));
    return reply.subarray(32, 32 + reply.readUInt32LE(16) * (reply[1] / 8));
  }

  async ids(windowId, name) {
    const value = await this.property(windowId, name);
    return Array.from({ length: value.length >> 2 }, (_, index) => value.readUInt32LE(index * 4));
  }

  // The name the window manager gives itself (EWMH), "" when there is none.
  async managerName() {
    const [check] = await this.ids(this.client.setup.root, "_NET_SUPPORTING_WM_CHECK");
    return check ? (await this.property(check, "_NET_WM_NAME")).toString("utf8") : "";
  }

  // The process that opened a window, 0 when it does not say.
  async processOf(id) { return (await this.ids(id, "_NET_WM_PID"))[0] || 0; }

  // -> { parent, children }, children from the bottom to the top.
  async tree(id) {
    const reply = await this.client.request(REQUEST.queryTree, 0, words(id));
    return { parent: reply.readUInt32LE(12), children: Array.from({ length: reply.readUInt16LE(16) }, (_, index) => reply.readUInt32LE(32 + index * 4)) };
  }

  // The child of the root that holds this window (its frame), 0 when the window is gone.
  async frameOf(id) {
    const { root } = this.client.setup;
    for (let frame = id, depth = 0; depth < MAX_FRAME_DEPTH; depth++) {
      const parent = await this.tree(frame).then((node) => node.parent, () => 0);
      if (parent === root) return frame;
      if (!parent) return 0;
      frame = parent;
    }
    return 0;
  }

  // The log out dialogs of some desktops (XFCE, LXQt) bypass the window manager, which does not list them. Menus and tooltips do too: left out.
  async unmanagedPowerDialogs(children) {
    const found = await Promise.all(children.map(async (id) => {
      const attributes = await this.client.request(REQUEST.getAttributes, 0, words(id));
      return attributes[26] === VIEWABLE && attributes[27] === 1 && isPowerDialog({ app: programOf(await this.property(id, "WM_CLASS")) });
    // It may close meanwhile.
    }).map((promise) => promise.catch(() => false)));
    return children.filter((_, index) => found[index]);
  }

  // Front window first, in the order of the X server: some window managers (jwm) publish their stacking list upside down.
  async stack() {
    const { root } = this.client.setup;
    const managed = await this.ids(root, "_NET_CLIENT_LIST_STACKING");
    const listed = managed.length ? managed : await this.ids(root, "_NET_CLIENT_LIST");
    const frames = await Promise.all(listed.map((id) => this.frameOf(id)));
    const { children } = await this.tree(root);
    if (listed.length) {
      const place = new Map(listed.map((id, index) => [id, children.indexOf(frames[index])]));
      for (const id of await this.unmanagedPowerDialogs(children)) place.set(id, children.indexOf(id));
      return [...place.keys()].sort((a, b) => place.get(b) - place.get(a));
    }
    children.reverse();
    const isShown = await Promise.all(children.map((id) => this.client.request(REQUEST.getAttributes, 0, words(id)).then((reply) => reply[26] === VIEWABLE, () => false)));
    const shown = children.filter((_, index) => isShown[index]);
    const own = this.ownPid();
    if (!own) return shown;
    // By its process, never by its name, which any program could take to hide from the rules. A window can claim a process too:
    // only one that bypasses the window manager, as the banner does, is left out.
    const isOwn = await Promise.all(shown.map((id) => Promise.all([this.processOf(id), this.isUnmanaged(id)]).then(([pid, isUnmanaged]) => isUnmanaged && pid === own, () => false)));
    return shown.filter((_, index) => !isOwn[index]);
  }

  // The child of the root that holds the window with the keyboard, 0 when there is none or it cannot be read.
  async focusedFrame() {
    const focus = await this.client.request(REQUEST.getFocus, 0).then((reply) => reply.readUInt32LE(8), () => 0);
    return focus > FOCUS_POINTER_ROOT ? this.frameOf(focus) : 0;
  }

  // One that bypasses the window manager.
  async isUnmanaged(id) { return (await this.client.request(REQUEST.getAttributes, 0, words(id)))[27] === 1; }

  async describe(id, activeId, currentDesktop) {
    const [geometry, place, name, oldName, className, attributes, states, [desktop], hidden] = await Promise.all([
      this.client.request(REQUEST.getGeometry, 0, words(id)),
      this.client.request(REQUEST.translate, 0, words(id, this.client.setup.root, 0)),
      this.property(id, "_NET_WM_NAME"),
      this.property(id, "WM_NAME"),
      this.property(id, "WM_CLASS"),
      this.client.request(REQUEST.getAttributes, 0, words(id)),
      this.ids(id, "_NET_WM_STATE"),
      this.ids(id, "_NET_WM_DESKTOP"),
      this.atom("_NET_WM_STATE_HIDDEN"),
    ]);
    return {
      id,
      title: (name.toString("utf8") || oldName.toString("latin1")).slice(0, MAX_TITLE_CHARS),
      app: programOf(className),
      x: place.readInt16LE(12), y: place.readInt16LE(14),
      width: geometry.readUInt16LE(16), height: geometry.readUInt16LE(18),
      isActive: id === activeId,
      // Listed but not on the screen: reduced, or on another workspace.
      isMinimized: attributes[26] !== VIEWABLE || states.includes(hidden) || (desktop !== undefined && currentDesktop !== undefined && desktop !== ALL_DESKTOPS && desktop !== currentDesktop),
    };
  }

  async list() {
    const { root } = this.client.setup;
    const [stack, [activeId], [currentDesktop]] = await Promise.all([this.stack(), this.ids(root, "_NET_ACTIVE_WINDOW"), this.ids(root, "_NET_CURRENT_DESKTOP")]);
    const ids = stack.slice(0, MAX_WINDOWS);
    // The active one is always told, or the call fails: the core would take its absence for "nothing in front".
    if (activeId && !ids.includes(activeId)) ids.push(activeId);
    // A window may close while it is being described.
    const found = (await Promise.all(ids.map((id) => this.describe(id, activeId, currentDesktop).catch(() => null)))).filter((window) => window && (window.title || window.app || window.isActive));
    if (activeId && !found.some((window) => window.isActive)) throw new Error("The active window closed while the windows were being read.");
    if (!found.some((window) => isPowerDialog(window) && !window.isActive)) return found;
    const focused = await this.focusedFrame();
    return found.map((window) => (window.id === focused && isPowerDialog(window) ? { ...window, takesKeyboard: true } : window));
  }

  // Asks this very window to close, as its own close button does, and no other. false: it is gone already.
  async close(id) {
    if (!(await this.stack()).includes(id)) return false;
    const event = Buffer.alloc(32);
    event[0] = CLIENT_MESSAGE;
    event[1] = 32;
    event.writeUInt32LE(id, 4);
    event.writeUInt32LE(await this.atom("WM_PROTOCOLS"), 8);
    event.writeUInt32LE(await this.atom("WM_DELETE_WINDOW"), 12);
    this.client.send(REQUEST.sendEvent, 0, Buffer.concat([words(id, 0), event]));
    await this.client.sync();
    return true;
  }

  // false: the window is gone.
  async focus(id) {
    const { root } = this.client.setup;
    if (!(await this.stack()).includes(id)) return false;
    if (!await this.isUnmanaged(id).catch(() => false) && (await this.ids(root, "_NET_SUPPORTED")).includes(await this.atom("_NET_ACTIVE_WINDOW"))) {
      const event = Buffer.alloc(32);
      event[0] = CLIENT_MESSAGE;
      event[1] = 32;
      event.writeUInt32LE(id, 4);
      event.writeUInt32LE(await this.atom("_NET_ACTIVE_WINDOW"), 8);
      event.writeUInt32LE(FROM_A_TOOL, 12);
      this.client.send(REQUEST.sendEvent, 0, Buffer.concat([words(root, MANAGER_EVENTS), event]));
    } else {
      this.client.send(REQUEST.configure, 0, words(id, STACK_MODE, 0));
      this.client.send(REQUEST.setFocus, FOCUS_POINTER_ROOT, words(id, 0));
    }
    await this.client.sync();
    return true;
  }
}
