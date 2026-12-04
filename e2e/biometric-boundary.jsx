// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { createRoot } from "react-dom/client";
import { BiometricBoundary } from "../apps/web/src/native-biometric.jsx";
localStorage.setItem("noyau:profile", "owner");
let stateListener; window.unlockCount = 0; window.testNow = 1000000;
const runtime = {
  isNative: true, now: () => window.testNow, nativeServer: () => "https://home.example",
  client: () => ({ record: async () => ({ id: "device", label: "Face ID · ios" }), unlock: async () => { window.unlockCount++; if (window.failUnlock) throw Object.assign(new Error("LAErrorUserCancel -2"), { code: "CANCELLED" }); stateListener?.({ isActive: false }); await new Promise(resolve => setTimeout(resolve, 10)); setTimeout(() => stateListener?.({ isActive: true }), 10); } }),
  passwordFallback: async () => {},
  app: { addListener: async (_, callback) => { stateListener = callback; window.setAppState = callback; return { remove() {} }; } },
};
createRoot(document.getElementById("root")).render(<BiometricBoundary runtime={runtime}><div>Contenu déverrouillé<input aria-label="Brouillon" /></div></BiometricBoundary>);
