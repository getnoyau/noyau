// Paquets : Windows (installeur NSIS + portable), macOS (dmg universel), Linux (AppImage).
// Sans signature : la signature Apple et Windows viendra du coffre (variables CSC_* en CI), rien ici.
const path = require("node:path");

const onWindows = process.platform === "win32";

module.exports = {
  appId: "com.noyau.desktop",
  productName: "Noyau",
  copyright: "Noyau contributors, AGPL-3.0",
  directories: { output: "dist", buildResources: "build" },
  files: ["main.cjs", "preload.cjs", "lib.cjs", "local-server.cjs", "e2e.cjs", "shared/**", "connect/**", "build/icon.png", "build/icon.ico", "build/tray.png", "package.json"],
  asar: true,
  protocols: [{ name: "Noyau", schemes: ["noyau"] }],
  artifactName: "Noyau-${version}-${os}-${arch}.${ext}",
  win: {
    target: [{ target: "nsis", arch: ["x64", "arm64"] }, { target: "portable", arch: ["x64"] }],
    icon: "build/icon.ico",
    // Hors Windows, rcedit demanderait wine : l'icône et les infos de version sont posées par afterPack (resedit, pur JS).
    signAndEditExecutable: onWindows,
  },
  portable: { artifactName: "Noyau-${version}-portable.${ext}" },
  nsis: {
    oneClick: false,
    perMachine: false,
    allowToChangeInstallationDirectory: true,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    shortcutName: "Noyau",
    // Un installeur par architecture plutôt qu'un seul de 230 Mo contenant les deux.
    buildUniversalInstaller: false,
    artifactName: "Noyau-${version}-setup-${arch}.${ext}",
    installerIcon: "build/icon.ico",
    uninstallerIcon: "build/icon.ico",
  },
  mac: {
    target: [{ target: "dmg", arch: ["universal"] }, { target: "zip", arch: ["universal"] }],
    icon: "build/icon.png",
    category: "public.app-category.developer-tools",
    // Signature ad hoc : sans elle, macOS sur Apple Silicon refuse de lancer l'app (« endommagée »).
    identity: process.env.CSC_LINK || process.env.CSC_NAME ? undefined : "-",
    hardenedRuntime: Boolean(process.env.CSC_LINK || process.env.CSC_NAME),
    // Hardened runtime: V8 needs JIT, and dictation needs the microphone.
    entitlements: "build/entitlements.mac.plist",
    entitlementsInherit: "build/entitlements.mac.plist",
    gatekeeperAssess: false,
    extendInfo: { NSMicrophoneUsageDescription: "Dictée vocale dans Noyau." },
  },
  dmg: { artifactName: "Noyau-${version}-mac-universal.${ext}" },
  linux: { target: [{ target: "AppImage", arch: ["x64"] }], icon: "build/icon.png", category: "Development" },
  afterPack: path.join(__dirname, "scripts", "after-pack.cjs"),
};
