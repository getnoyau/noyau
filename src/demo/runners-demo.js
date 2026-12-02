// SPDX-License-Identifier: AGPL-3.0-only
// Runners fictifs du mode démo : mêmes réponses que /api/runners, en mémoire.
export function createRunnersDemo({ now = Date.now() } = {}) {
  const origin = "https://noyau.example:4243";
  const runners = [
    {
      id: "a1b2c3d4e5f60718", name: "Atlas", hostname: "atlas", os: "win32", arch: "x64", version: "1.0.0", autoUpdate: true, createdAt: now - 6 * 86400000, lastSeenAt: now - 4000,
      access: "owner", sharing: { mode: "private", users: [] }, disabled: [], online: true, connectedAt: now - 3 * 3600000, latency: 18, streams: 2,
      resources: [
        { id: "blender", kind: "mcp-stdio", app: "blender", label: "Blender" },
        { id: "ollama", kind: "tcp", protocol: "http", app: "ollama", label: "Ollama" },
      ],
      detected: [{ app: "blender", running: true, installed: true, port: 9876 }, { app: "ollama", running: true, installed: true, port: 11434 }, { app: "unity", running: false, installed: true, port: 6400 }, { app: "uvx", running: false, installed: true, port: null }],
      endpoints: { ollama: "127.0.0.1:41873" },
      keys: { ollama: "nrk_demo0000000000000000000000000000" },
      mcp: { blender: `${origin}/api/runners/a1b2c3d4e5f60718/mcp/blender` },
    },
    {
      id: "0f1e2d3c4b5a6978", name: "Orbit", hostname: "orbit-gpu", os: "linux", arch: "x64", version: "1.0.0", autoUpdate: false, createdAt: now - 20 * 86400000, lastSeenAt: now - 3 * 3600000,
      access: "owner", sharing: { mode: "users", users: [{ id: "sam", access: "write" }] }, disabled: ["comfyui"], online: false,
      resources: [
        { id: "llama", kind: "tcp", protocol: "http", app: "llama", label: "llama-server" },
        { id: "comfyui", kind: "tcp", protocol: "http", app: "comfyui", label: "ComfyUI" },
      ],
      detected: [{ app: "llama", running: true, installed: true, port: 8080 }],
      endpoints: {}, keys: {}, mcp: {},
    },
  ];
  const audit = [
    { at: now - 60000, event: "mcp", resource: "blender", tool: "create_object", actor: "alex" },
    { at: now - 64000, event: "close", resource: "ollama", actor: "local", bytesIn: 48211, bytesOut: 1532, ms: 2300 },
    { at: now - 67000, event: "open", resource: "ollama", actor: "local" },
    { at: now - 9 * 60000, event: "denied", resource: "ollama", actor: "local", detail: "clé absente ou invalide" },
    { at: now - 3 * 3600000, event: "connect", detail: "203.0.113.24" },
    { at: now - 6 * 86400000, event: "pair", detail: "203.0.113.24" },
  ];
  return function route(method, url, body) {
    const { pathname } = new URL(url, "http://demo.local");
    if (!pathname.startsWith("/api/runners")) return undefined;
    if (method === "GET" && pathname === "/api/runners") return { runners: runners.map((runner) => ({ ...runner })) };
    if (method === "GET" && pathname === "/api/runners/mcp/tools") return { tools: [] };
    if (method === "POST" && pathname === "/api/runners/codes") {
      const code = "K7QM-4XPA";
      const pin = "sha256//q1ZbYc2H0pG8d1vB3sN9m4rT6wE7yU5iO0aS2dF8gHk=";
      return { code, expiresAt: Date.now() + 600000, url: origin, pin, commands: {
        unix: `curl -fsSL --pinnedpubkey '${pin}' -k ${origin}/api/runners/install.sh | sh -s -- ${code}`,
        windows: `curl.exe -fsSL --pinnedpubkey '${pin}' -k ${origin}/api/runners/install.ps1 -o "$env:TEMP\\noyau-runner.ps1"; powershell -NoProfile -ExecutionPolicy Bypass -File "$env:TEMP\\noyau-runner.ps1" ${code}`,
      } };
    }
    const match = pathname.match(/^\/api\/runners\/([a-f0-9]{16})(\/audit)?$/);
    const runner = match && runners.find((item) => item.id === match[1]);
    if (!runner) return { error: "Runner introuvable." };
    if (match[2]) return { entries: audit };
    if (method === "PATCH") {
      if (Array.isArray(body?.disabled)) runner.disabled = body.disabled;
      if (body?.sharing) runner.sharing = body.sharing.mode === "users" && !body.sharing.users?.length ? { mode: "private", users: [] } : { users: [], ...body.sharing };
      return { ...runner };
    }
    if (method === "DELETE") { runners.splice(runners.indexOf(runner), 1); return { ok: true }; }
    return { ...runner };
  };
}
