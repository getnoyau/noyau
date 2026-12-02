// SPDX-License-Identifier: AGPL-3.0-only
// Windows construit hors Windows : pose l'icône et les infos de version dans Noyau.exe sans wine.
const fs = require("node:fs");
const path = require("node:path");

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== "win32" || process.platform === "win32") return;
  const { NtExecutable, NtExecutableResource, Data, Resource } = await import("resedit");
  const exePath = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.exe`);
  const exe = NtExecutable.from(fs.readFileSync(exePath), { ignoreCert: true });
  const res = NtExecutableResource.from(exe);
  const icon = Data.IconFile.from(fs.readFileSync(path.join(__dirname, "..", "build", "icon.ico")));
  const groups = Resource.IconGroupEntry.fromEntries(res.entries);
  const groupId = groups.length ? groups[0].id : 1;
  const lang = groups.length ? groups[0].lang : 1033;
  Resource.IconGroupEntry.replaceIconsForResource(res.entries, groupId, lang, icon.icons.map((item) => item.data));

  const version = context.packager.appInfo.version;
  const [major, minor, patch] = version.split(".").map((part) => Number.parseInt(part, 10) || 0);
  const infos = Resource.VersionInfo.fromEntries(res.entries);
  const info = infos[0] || Resource.VersionInfo.createEmpty();
  info.setFileVersion(major, minor, patch, 0, 1033);
  info.setProductVersion(major, minor, patch, 0, 1033);
  info.setStringValues({ lang: 1033, codepage: 1200 }, {
    FileDescription: "Noyau",
    ProductName: "Noyau",
    CompanyName: "Noyau",
    LegalCopyright: "AGPL-3.0",
    OriginalFilename: "Noyau.exe",
    InternalName: "Noyau",
    FileVersion: version,
    ProductVersion: version,
  });
  info.outputToResourceEntries(res.entries);
  res.outputResource(exe);
  fs.writeFileSync(exePath, Buffer.from(exe.generate()));
};
