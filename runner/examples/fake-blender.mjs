#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Faux Blender pour les tests et les démonstrations : imite l'extension Blender MCP (JSON sur TCP, port 9876 par défaut).
import net from "node:net";

export function startFakeBlender({ port = 9876, host = "127.0.0.1" } = {}) {
  const scene = { name: "Atlas", objects: [{ name: "Cube", type: "MESH", location: [0, 0, 0] }, { name: "Camera", type: "CAMERA", location: [7, -6, 5] }] };
  const handlers = {
    get_scene_info: () => ({ name: scene.name, object_count: scene.objects.length, objects: scene.objects }),
    create_object: ({ type = "CUBE", name, location = [0, 0, 0] } = {}) => {
      const object = { name: name || `${type[0]}${type.slice(1).toLowerCase()}.${String(scene.objects.length).padStart(3, "0")}`, type: "MESH", location };
      scene.objects.push(object);
      return object;
    },
  };
  const server = net.createServer((socket) => {
    let buffer = "";
    socket.on("error", () => {});
    socket.on("data", (chunk) => {
      buffer += chunk;
      let command;
      try { command = JSON.parse(buffer); } catch { return; }
      buffer = "";
      const handler = handlers[command.type];
      socket.write(JSON.stringify(handler ? { status: "success", result: handler(command.params) } : { status: "error", message: `Commande inconnue : ${command.type}` }));
    });
  });
  return new Promise((resolve) => server.listen(port, host, () => resolve({ server, scene, port: server.address().port })));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { port } = await startFakeBlender({ port: Number(process.env.BLENDER_PORT || 9876) });
  console.error(`Faux Blender à l'écoute sur 127.0.0.1:${port}`);
}
