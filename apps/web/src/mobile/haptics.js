// SPDX-License-Identifier: AGPL-3.0-only
import { Haptics, ImpactStyle } from "@capacitor/haptics";

// Subtle haptic feedback: the iPhone/Android motor in the app, a short browser vibration otherwise.
export function hapticTick(strong = false) {
  try { Haptics.impact({ style: strong ? ImpactStyle.Medium : ImpactStyle.Light }).catch(() => {}); } catch { /* facultatif */ }
}
