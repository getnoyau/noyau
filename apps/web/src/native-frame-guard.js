// SPDX-License-Identifier: AGPL-3.0-only
// Whether frames of this app are cut off from native code. Only the installed binary can say so (NoyauLiveUi.info():
// NoyauFrameGuard on iOS, FrameGuard on Android): an app without that answer keeps showing agent HTML as code.
import { useSyncExternalStore } from "react";
import { Capacitor, registerPlugin } from "@capacitor/core";

let isIsolated = false;
const listeners = new Set();

export async function askFramesIsolated(plugin) {
  try { return (await plugin.info())?.framesIsolated === true; } catch { return false; }
}

if (Capacitor.isNativePlatform()) {
  askFramesIsolated(registerPlugin("NoyauLiveUi")).then((answer) => {
    isIsolated = answer;
    for (const listener of listeners) listener();
  });
}

const subscribe = (listener) => { listeners.add(listener); return () => listeners.delete(listener); };
export const useFramesIsolated = () => useSyncExternalStore(subscribe, () => isIsolated);
