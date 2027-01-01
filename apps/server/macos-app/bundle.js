// SPDX-License-Identifier: AGPL-3.0-only
// What the application "Noyau" is: its name, identity, and the sentences macOS shows when it asks on its behalf.
export const APP = "Noyau.app";
export const BUNDLE_ID = "app.noyau.service";
export const EXECUTABLE = "Noyau";
export const ASSET = "noyau-app-macos.zip";
// Under the hardened runtime, the responsible application needs it for the AppleScript its programs send.
export const ENTITLEMENTS = ["com.apple.security.automation.apple-events"];

const USAGE = {
  NSDesktopFolderUsageDescription: "Noyau and its agents work on the files you keep on the Desktop.",
  NSDocumentsFolderUsageDescription: "Noyau and its agents work on the files you keep in Documents.",
  NSDownloadsFolderUsageDescription: "Noyau and its agents work on the files you keep in Downloads.",
  NSRemovableVolumesUsageDescription: "Noyau and its agents work on the files of your external disks.",
  NSNetworkVolumesUsageDescription: "Noyau and its agents work on the files of your network shares.",
  NSAppleEventsUsageDescription: "Noyau agents control other applications when you ask them to.",
};

const strings = (values) => Object.entries(values).map(([key, value]) => `<key>${key}</key><string>${value}</string>`).join("\n");

export const infoPlist = () => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
${strings({ CFBundleIdentifier: BUNDLE_ID, CFBundleName: "Noyau", CFBundleDisplayName: "Noyau", CFBundleExecutable: EXECUTABLE, CFBundlePackageType: "APPL", CFBundleShortVersionString: "1.0", CFBundleVersion: "1", LSMinimumSystemVersion: "14.0", CFBundleIconFile: "Noyau", ...USAGE })}
<key>LSUIElement</key><true/>
</dict></plist>
`;
