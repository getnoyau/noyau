// SPDX-License-Identifier: AGPL-3.0-only
// What computer control misses, in the language of the interface: from the server's code. Its English sentence is only for a code this version does not know.
import { tr } from "../i18n.js";

const TEXT = {
  screenNotOwner: "computerSetup.reason.notOwner", screenService: "computerSetup.reason.service", screenHelper: "computerSetup.reason.helper",
  screenUnavailable: "computerSetup.reason.unavailable", screenOff: "computerSetup.reason.off", screenPermission: "computerSetup.reason.permission",
  screenNotAllowed: "computerSetup.reason.notAllowed", screenShared: "computerSetup.reason.shared", screenSilent: "computerSetup.reason.silent",
};

export const missingText = (missing) => (Object.hasOwn(TEXT, missing?.code || "") ? tr(TEXT[missing.code]) : missing?.message || "");
