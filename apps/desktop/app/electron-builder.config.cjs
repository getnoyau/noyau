// Packages: Windows (NSIS x64/arm64, portable, zip), macOS (dmg/zip universal, arm64, x64), Linux (AppImage, deb, tar.gz).
// Sans signature : la signature Apple et Windows viendra du coffre (variables CSC_* en CI), rien ici.
const path = require("node:path");

const onWindows = process.platform === "win32";
// Each Linux runner builds its own architecture (CI sets NOYAU_LINUX_ARCH=arm64 on the ARM runner).
const linuxArch = [process.env.NOYAU_LINUX_ARCH || "x64"];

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
    target: [{ target: "nsis", arch: ["x64", "arm64"] }, { target: "portable", arch: ["x64"] }, { target: "zip", arch: ["x64", "arm64"] }],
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
    target: [{ target: "dmg", arch: ["universal", "arm64", "x64"] }, { target: "zip", arch: ["universal", "arm64", "x64"] }],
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
  dmg: { artifactName: "Noyau-${version}-mac-${arch}.${ext}" },
  linux: { target: ["AppImage", "deb", "tar.gz"].map((target) => ({ target, arch: linuxArch })), icon: "build/icon.png", category: "Development", maintainer: "Noyau <contact@getnoyau.com>", synopsis: "Workspace for AI coding agents" },
  deb: { artifactName: "Noyau-${version}-${arch}.${ext}" },
  // Writes latest*.yml update feeds next to the packages; --publish never keeps uploads in the workflow.
  publish: [{ provider: "github", owner: "getnoyau", repo: "noyau", releaseType: "release" }],
  afterPack: path.join(__dirname, "scripts", "after-pack.cjs"),
};
