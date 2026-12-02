// SPDX-License-Identifier: AGPL-3.0-only
import { Haptics, ImpactStyle } from "@capacitor/haptics";

// Retour haptique discret : moteur de l'iPhone/Android dans l'app, vibration courte du navigateur sinon.
export function hapticTick(strong = false) {
  try { Haptics.impact({ style: strong ? ImpactStyle.Medium : ImpactStyle.Light }).catch(() => {}); } catch { /* facultatif */ }
}
