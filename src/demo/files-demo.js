// SPDX-License-Identifier: AGPL-3.0-only
// Fichiers fictifs des projets de démonstration : liste et contenu, pour voir l'aperçu de fichier.
const DAY = 86400000;
const FILES = {
  "notes-de-lancement.md": { type: "text/markdown", age: 0.2, text: "# Lancement d'Atlas 2.0\n\n## À faire avant la sortie\n\n- Paiement en un geste sur iPhone et Android\n- Mode sombre vérifié sur les écrans de réservation\n- Textes de l'App Store relus\n\n## Chiffres de la bêta\n\n| Semaine | Réservations | Taux de conversion |\n|---|---|---|\n| 1 | 412 | 3,1 % |\n| 2 | 538 | 3,6 % |\n\n> Le parcours de paiement passe de 4 écrans à 1.\n" },
  "tarifs-2027.csv": { type: "text/csv", age: 1.5, text: "Formule,Prix mensuel,Réservations incluses,Support\nDécouverte,0 €,20,Communauté\nPro,19 €,500,E-mail\nÉquipe,49 €,3000,Prioritaire\nEntreprise,Sur devis,Illimitées,Dédié\n" },
  "checkout.js": { type: "text/javascript", age: 0.05, text: "// Choisit le moyen de paiement natif selon la plateforme.\nexport function paymentSheet(platform, cart) {\n  const methods = platform === \"ios\" ? [\"apple-pay\", \"card\"] : [\"google-pay\", \"card\"];\n  return { methods, total: cart.reduce((sum, item) => sum + item.price * item.quantity, 0) };\n}\n" },
  "logo-atlas.svg": { type: "image/svg+xml", age: 6, text: "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"512\" height=\"512\" viewBox=\"0 0 512 512\"><rect width=\"512\" height=\"512\" rx=\"112\" fill=\"#2f6df6\"/><path d=\"M256 104 392 408h-62l-28-66H210l-28 66h-62zm0 104-30 82h60z\" fill=\"#fff\"/></svg>" },
  "capture-accueil.svg": { type: "image/svg+xml", age: 0.6, text: "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"1280\" height=\"800\" viewBox=\"0 0 1280 800\"><rect width=\"1280\" height=\"800\" fill=\"#eef1f5\"/><rect width=\"1280\" height=\"72\" fill=\"#ffffff\"/><rect x=\"40\" y=\"24\" width=\"120\" height=\"24\" rx=\"6\" fill=\"#2f6df6\"/><rect x=\"40\" y=\"120\" width=\"560\" height=\"56\" rx=\"8\" fill=\"#1b2330\"/><rect x=\"40\" y=\"200\" width=\"420\" height=\"20\" rx=\"6\" fill=\"#9aa5b4\"/><rect x=\"40\" y=\"260\" width=\"200\" height=\"52\" rx=\"26\" fill=\"#2f6df6\"/><rect x=\"680\" y=\"120\" width=\"560\" height=\"600\" rx=\"24\" fill=\"#d6deea\"/><circle cx=\"960\" cy=\"380\" r=\"120\" fill=\"#f2b544\"/></svg>" },
  "maquette-paiement.svg": { type: "image/svg+xml", age: 3, text: "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"390\" height=\"640\" viewBox=\"0 0 390 640\"><rect width=\"390\" height=\"640\" rx=\"36\" fill=\"#10151a\"/><rect x=\"24\" y=\"60\" width=\"342\" height=\"120\" rx=\"18\" fill=\"#1d2630\"/><text x=\"44\" y=\"110\" fill=\"#e8eef2\" font-family=\"sans-serif\" font-size=\"22\" font-weight=\"700\">Chambre double</text><text x=\"44\" y=\"145\" fill=\"#93a1ad\" font-family=\"sans-serif\" font-size=\"16\">2 nuits · 248 €</text><rect x=\"24\" y=\"540\" width=\"342\" height=\"56\" rx=\"28\" fill=\"#f4f6f8\"/><text x=\"195\" y=\"575\" fill=\"#10151a\" font-family=\"sans-serif\" font-size=\"18\" font-weight=\"700\" text-anchor=\"middle\">Payer avec Apple Pay</text></svg>" }
};

// Fichiers lourds sans contenu lisible : ils montrent tailles, familles et vignette de repli.
const HEAVY = {
  "demo-paiement.mp4": { type: "video/mp4", age: 2, size: 18_400_000 },
  "contrat-hebergement.pdf": { type: "application/pdf", age: 9, size: 284_000 },
  "build-ios-2.0.zip": { type: "application/zip", age: 0.9, size: 48_200_000 },
  "rapport-beta.docx": { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", age: 4, size: 96_500 },
};
for (const [name, file] of Object.entries(HEAVY)) FILES[name] = { ...file, text: "" };
const FOLDERS = { "maquette-paiement.svg": "Maquettes", "logo-atlas.svg": "Maquettes" };
// Fichiers ajoutés pendant la visite de démo : gardés en mémoire, servis comme les autres.
const UPLOADS = new Map();

export function demoProjectFiles(now = Date.now()) {
  const base = Object.entries(FILES).map(([name, file]) => ({ name, size: file.size ?? new Blob([file.text]).size, updatedAt: new Date(now - file.age * DAY).toISOString(), extension: `.${name.split(".").pop()}` }));
  const added = [...UPLOADS].map(([name, file]) => ({ name, size: file.blob.size, updatedAt: file.updatedAt, extension: `.${name.split(".").pop()}`, folder: file.folder }));
  return [...base.filter((file) => !UPLOADS.has(file.name)), ...added];
}

// Réponse brute d'un fichier, ou null si ce n'est pas une adresse de fichier de démonstration.
export function demoFileResponse(method, pathname) {
  const match = method === "GET" && pathname.match(/^\/api\/projects\/[^/]+\/files\/([^/]+)$/);
  const name = match && decodeURIComponent(match[1]);
  if (name && UPLOADS.has(name)) return new Response(UPLOADS.get(name).blob, { status: 200, headers: { "Content-Type": UPLOADS.get(name).blob.type || "application/octet-stream" } });
  const file = name && FILES[name];
  return file ? new Response(file.text, { status: 200, headers: { "Content-Type": file.type } }) : null;
}

// Fichiers modifiables de la démo : dossiers, corbeille restaurable, rangement.
export function createFilesDemo({ now = Date.now() } = {}) {
  const assign = { ...FOLDERS };
  const folders = ["Maquettes"];
  UPLOADS.clear();
  const trash = [];
  const DAYS = 30;
  const live = () => demoProjectFiles(now).filter((file) => !trash.some((item) => item.name === file.name)).map((file) => ({ ...file, folder: assign[file.name] || file.folder || null }));
  const base = /^\/api\/projects\/[^/]+\/files/;
  return function route(method, url, body) {
    const { pathname } = new URL(url, "http://demo.local");
    if (!base.test(pathname)) return undefined;
    const rest = pathname.replace(base, "");
    if (method === "GET" && rest === "") return { files: live(), folders, access: "owner", scope: "project", folderSharing: {}, folderAccess: {} };
    if (method === "GET" && rest === "/sort") return { status: "idle", deleted: [], kept: [], trash: trash.map((item) => ({ ...item, expiresAt: new Date(Date.parse(item.trashedAt) + DAYS * 86400000).toISOString() })), retention: { trashDays: DAYS, expireDays: 30 } };
    if (method === "POST" && rest === "/trash") {
      const present = new Set(live().map((file) => file.name));
      const trashed = (body.names || []).filter((name) => present.has(name)).map((name, index) => ({ id: `0000000${index + trash.length}`.slice(-8), name, size: live().find((file) => file.name === name)?.size || 0, reason: "Supprimé à la main.", manual: true, trashedAt: new Date().toISOString() }));
      trash.push(...trashed);
      return { trashed, failed: [], trashDays: DAYS };
    }
    const restore = method === "POST" && rest.match(/^\/trash\/([^/]+)\/restore$/);
    if (restore) { const index = trash.findIndex((item) => item.id === restore[1]); if (index >= 0) trash.splice(index, 1); return { ok: true }; }
    if (method === "POST" && rest === "" && typeof body?.get === "function") {
      const file = body.get("file");
      if (!file) return { error: "Aucun fichier" };
      UPLOADS.set(file.name, { blob: file, updatedAt: new Date().toISOString(), folder: body.get("folder") || null });
      return { ok: true, name: file.name };
    }
    if (method === "POST" && rest === "/folders") { if (body.name && !folders.includes(body.name)) folders.push(body.name); return { ok: true }; }
    const folder = method === "DELETE" && rest.match(/^\/folders\/([^/]+)$/);
    if (folder) { const name = decodeURIComponent(folder[1]); folders.splice(folders.indexOf(name) >>> 0, folders.includes(name) ? 1 : 0); for (const key of Object.keys(assign)) if (assign[key] === name) delete assign[key]; return { ok: true }; }
    if (method === "DELETE" && rest === "/trash") { trash.splice(0); return { ok: true }; }
    const forever = method === "DELETE" && rest.match(/^\/trash\/([^/]+)$/);
    if (forever) { const index = trash.findIndex((item) => item.id === forever[1]); if (index >= 0) trash.splice(index, 1); return { ok: true }; }
    const grant = method === "GET" && rest.match(/^\/([^/]+)\/grant$/);
    if (grant) return { grant: "demo", downloadUrl: `/download/project-file/demo/${grant[1]}` };
    if (method === "POST" && rest === "/move") { if (body.folder) assign[body.filename] = body.folder; else delete assign[body.filename]; return { ok: true }; }
    return undefined;
  };
}
