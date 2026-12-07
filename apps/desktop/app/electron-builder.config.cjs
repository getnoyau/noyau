// SPDX-License-Identifier: AGPL-3.0-only
// Packages: Windows (NSIS x64/arm64, portable, zip), macOS (dmg/zip arm64, x64), Linux (AppImage, deb, tar.gz).
// Signing comes from CI secrets (CSC_*, APPLE_*), nothing here.
const path = require("node:path");

const onWindows = process.platform === "win32";
// Each Linux runner builds its own architecture (CI sets NOYAU_LINUX_ARCH=arm64 on the ARM runner).
const linuxArch = [process.env.NOYAU_LINUX_ARCH || "x64"];
// Microsoft Store package, only when the Partner Center identity is known (Product identity page). The Store signs it.
const store = process.env.NOYAU_MSIX_IDENTITY && process.env.NOYAU_MSIX_PUBLISHER;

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
    target: [{ target: "nsis", arch: ["x64", "arm64"] }, { target: "portable", arch: ["x64"] }, { target: "zip", arch: ["x64", "arm64"] }, ...(store ? [{ target: "appx", arch: ["x64", "arm64"] }] : [])],
    icon: "build/icon.ico",
    // Outside Windows, rcedit would need wine: afterPack sets the icon and version info (resedit, pure JS).
    signAndEditExecutable: onWindows,
  },
  appx: {
    identityName: process.env.NOYAU_MSIX_IDENTITY,
    publisher: process.env.NOYAU_MSIX_PUBLISHER,
    publisherDisplayName: process.env.NOYAU_MSIX_PUBLISHER_NAME || "Noyau",
    applicationId: "Noyau",
    displayName: "Noyau",
    backgroundColor: "transparent",
    languages: ["en-US", "fr-FR"],
    artifactName: "Noyau-${version}-store-${arch}.${ext}",
  },
  portable: { artifactName: "Noyau-${version}-portable.${ext}" },
  nsis: {
    oneClick: false,
    perMachine: false,
    allowToChangeInstallationDirectory: true,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    shortcutName: "Noyau",
    // One installer per architecture rather than a single 230 MB one holding both.
    buildUniversalInstaller: false,
    artifactName: "Noyau-${version}-setup-${arch}.${ext}",
    installerIcon: "build/icon.ico",
    uninstallerIcon: "build/icon.ico",
  },
  mac: {
    target: [{ target: "dmg", arch: ["arm64", "x64"] }, { target: "zip", arch: ["arm64", "x64"] }],
    icon: "build/icon.png",
    category: "public.app-category.developer-tools",
    // Ad hoc signature: without it, macOS on Apple Silicon refuses to launch the app ("damaged").
    identity: process.env.CSC_LINK || process.env.CSC_NAME ? undefined : "-",
    hardenedRuntime: Boolean(process.env.CSC_LINK || process.env.CSC_NAME),
    // Hardened runtime: V8 needs JIT, and dictation needs the microphone.
    entitlements: "build/entitlements.mac.plist",
    entitlementsInherit: "build/entitlements.mac.plist",
    gatekeeperAssess: false,
    extendInfo: { NSMicrophoneUsageDescription: "Voice dictation in Noyau.", NSLocalNetworkUsageDescription: "Noyau connects to your Noyau server on this network." },
  },
  dmg: { artifactName: "Noyau-${version}-mac-${arch}.${ext}" },
  linux: { target: ["AppImage", "deb", "tar.gz"].map((target) => ({ target, arch: linuxArch })), icon: "build/icons", category: "Development", maintainer: "Noyau <contact@getnoyau.com>", synopsis: "Workspace for AI coding agents" },
  // electron-builder's defaults plus ALSA and libgbm1, which Electron loads at startup (absent on minimal desktops).
  // libasound2t64 first: on Ubuntu 24.04 the bare virtual name resolves to liboss4-salsa-asound2, which lacks symbols Electron needs.
  deb: { artifactName: "Noyau-${version}-${arch}.${ext}", depends: ["libgtk-3-0", "libnotify4", "libnss3", "libxss1", "libxtst6", "xdg-utils", "libatspi2.0-0", "libuuid1", "libsecret-1-0", "libasound2t64 | libasound2", "libgbm1"] },
  // Writes latest*.yml update feeds next to the packages; --publish never keeps uploads in the workflow.
  publish: [{ provider: "github", owner: "getnoyau", repo: "noyau", releaseType: "release" }],
  afterPack: path.join(__dirname, "scripts", "after-pack.cjs"),
};
