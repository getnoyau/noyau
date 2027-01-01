// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// The owner watching and driving this computer from the page: one at a time, over two connections of the screen helper
// (pictures on one, input on the other, so that a large picture never delays a click). Agents are off the screen meanwhile.
const IDLE_MS = 15 * 60_000;
const COPY_WAIT_MS = 250;
const TEXT_LIMIT = 100_000;
const BITRATE = 8_000_000;
const BUTTONS = new Set(["left", "right", "middle"]);
const MODIFIERS = new Set(["Meta", "Control", "Alt", "Shift"]);

const refusal = (message, statusCode = 409) => Object.assign(new Error(message), { statusCode });
const unit = (value) => (Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0);
const delta = (value) => (Number.isFinite(value) ? Math.round(Math.min(2000, Math.max(-2000, value))) : 0);

// -> the helper requests one message of the page stands for, or [] for what is not understood.
export function inputRequests(message, geometry) {
  const modifiers = () => (Array.isArray(message.modifiers) ? message.modifiers.filter((name) => MODIFIERS.has(name)) : []);
  // A place is a fraction of the picture: the page never needs to know the size of the screen.
  const place = () => ["move", { x: geometry.originX + unit(message.x) * (geometry.screenWidth - 1), y: geometry.originY + unit(message.y) * (geometry.screenHeight - 1) }];
  switch (message.t) {
    case "move": return [place()];
    case "down": case "up": return BUTTONS.has(message.button) ? [place(), ["button", { name: message.button, down: message.t === "down", modifiers: modifiers() }]] : [];
    case "scroll": return [["scroll", { dx: delta(message.dx), dy: delta(message.dy) }]];
    case "key": return typeof message.combo === "string" && message.combo.length <= 60 ? [["press", { combo: message.combo }]] : [];
    case "text": return typeof message.text === "string" && message.text ? [["type", { text: message.text.slice(0, 64) }]] : [];
    case "paste": return typeof message.text === "string" && message.text ? [["paste", { text: message.text.slice(0, TEXT_LIMIT) }]] : [];
    default: return [];
  }
}

/**
 * @param {{ connect: (onEvent: (event: any) => void) => Promise<{ client: any }>, takeScreen?: () => Promise<void>, giveScreenBack?: () => void,
 *   record?: (action: string, actorId: string, details: object) => void, now?: () => number, idleMs?: number, copyWaitMs?: number }} deps
 */
export function createRemoteScreen({ connect, takeScreen = async () => {}, giveScreenBack = () => {}, record = () => {}, now = Date.now, idleMs = IDLE_MS, copyWaitMs = COPY_WAIT_MS }) {
  /** @type {any} */
  let current = null;

  // viewer: { message(object), picture(isKey, number, data), closed(reason) }
  async function open(viewer, { actorId, device = "", address = "", maxWidth = 1920 }) {
    await current?.end("taken-over");
    const startedAt = now();
    const session = { device, since: startedAt, video: null, input: null, isEnded: false, idle: null, geometry: null, queue: Promise.resolve(), pendingMove: null, end, message };
    current = session;

    async function end(reason) {
      if (session.isEnded) return;
      session.isEnded = true;
      clearTimeout(session.idle);
      if (current === session) current = null;
      // The helper lets go of keys and buttons and takes its banner down when these connections close.
      session.input?.close();
      session.video?.close();
      if (!current) giveScreenBack();
      record("remote-screen-end", actorId, { device, address, reason, seconds: Math.round((now() - startedAt) / 1000) });
      viewer.closed(reason);
    }

    const active = () => {
      clearTimeout(session.idle);
      session.idle = setTimeout(() => void end("idle"), idleMs);
      session.idle.unref?.();
    };

    const onEvent = (event) => {
      if (session.isEnded) return;
      if (event.event === "picture" && event.data) {
        if (event.codec && event.codec !== session.codec) { session.codec = event.codec; viewer.message({ t: "codec", codec: event.codec }); }
        viewer.picture(Boolean(event.key), Number(event.number) || 0, event.data);
      } else if (event.event === "input" && event.kind === "stop") void end("stopped-at-computer");
      else if (event.event === "screenLost") void end("screen-lost");
    };

    const run = async (cmd, fields) => (await session.input.request(cmd, fields)).result;
    // One request at a time, in the order the page sent them: the helper would otherwise run them side by side.
    const chain = (work) => {
      session.queue = session.queue.then(async () => { if (!session.isEnded) await work(); }).catch((error) => { if (!session.isEnded) viewer.message({ t: "error", message: error.message }); });
    };

    function message(data) {
      if (session.isEnded || !data || !session.geometry) return;
      if (data.t === "ack") { session.video.request("screenAck", { number: Number(data.number) || 0 }).catch(() => {}); return; }
      if (data.t === "refresh") { session.video.request("screenRefresh").catch(() => {}); return; }
      active();
      if (data.t === "copy") {
        chain(async () => {
          await run("press", { combo: "Meta+c" });
          await new Promise((resolve) => { setTimeout(resolve, copyWaitMs); });
          viewer.message({ t: "clipboard", text: String(await run("clipboardText", {}) || "") });
        });
        return;
      }
      if (data.t === "move") {
        // Only the newest place matters while it waits its turn; anything else sent after closes it.
        if (session.pendingMove) { session.pendingMove.data = data; return; }
        const move = session.pendingMove = { data };
        chain(async () => { if (session.pendingMove === move) session.pendingMove = null; for (const [cmd, fields] of inputRequests(move.data, session.geometry)) await run(cmd, fields); });
        return;
      }
      session.pendingMove = null;
      chain(async () => { for (const [cmd, fields] of inputRequests(data, session.geometry)) await run(cmd, fields); });
    }

    try {
      await takeScreen();
      const [video, input] = [await connect(onEvent), await connect(onEvent)];
      session.video = video.client;
      session.input = input.client;
      if (session.isEnded) { video.client.close(); input.client.close(); throw refusal("This screen was taken by another of your devices."); }
      await run("banner", { name: device });
      session.geometry = (await session.video.request("screenStart", { maxWidth, bitrate: BITRATE })).result;
      // The helper going away ends the session: nothing else would say the picture stopped.
      void session.video.exited?.then(() => end("helper-gone"));
      record("remote-screen-start", actorId, { device, address });
      active();
      viewer.message({ t: "started", width: session.geometry.width, height: session.geometry.height });
      return session;
    } catch (error) {
      await end("failed");
      throw error;
    }
  }

  return {
    open,
    state: () => (current ? { device: current.device, since: current.since } : null),
    stop: (reason = "stopped") => current?.end(reason),
  };
}
