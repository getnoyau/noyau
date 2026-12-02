// SPDX-License-Identifier: AGPL-3.0-only
// Pont postMessage : la page demande une action du plugin, Noyau répond avec le résultat.
let next = 1;
const waiting = new Map();
window.addEventListener("message", (event) => {
  if (event.source !== window.parent || event.data?.type !== "noyau:result") return;
  const done = waiting.get(event.data.id);
  if (done) { waiting.delete(event.data.id); done(event.data); }
});
const action = (name, payload) => new Promise((resolve) => {
  const id = next++;
  waiting.set(id, resolve);
  window.parent.postMessage({ type: "noyau:action", id, action: name, payload }, "*");
});
// Stockage hors ligne : la collection « wishes » déclarée dans contributes.offline, lue et écrite sur l'appareil.
const offline = (op, extra = {}) => new Promise((resolve) => {
  const id = next++;
  waiting.set(id, resolve);
  window.parent.postMessage({ type: "noyau:offline", id, op, collection: "wishes", ...extra }, "*");
});
async function showWishes() {
  const reply = await offline("list");
  const list = document.getElementById("wishes");
  list.replaceChildren(...(reply.result || []).map((wish) => Object.assign(document.createElement("li"), { textContent: wish.text })));
}
document.getElementById("wish-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const input = document.getElementById("wish");
  if (!input.value.trim()) return;
  await offline("put", { recordId: `w-${Date.now().toString(36)}`, data: { text: input.value.trim() } });
  input.value = "";
  showWishes();
});
offline("pull").finally(showWishes);

document.getElementById("send").addEventListener("click", async () => {
  const reply = await action("greet", { name: "Léa" });
  document.getElementById("out").textContent = reply.error || `${reply.result.message} (${reply.result.total})`;
});
