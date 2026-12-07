// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState } from "react";
import { currentAppearance, isTechnicalPersona } from "./appearance.js";

// Live setup profile of the signed-in account: follows Settings > Appearance without a reload.
export function usePersona() {
  const [persona, setPersona] = useState(() => currentAppearance().persona);
  useEffect(() => {
    const onChange = (event) => setPersona(event.detail || currentAppearance().persona);
    window.addEventListener("noyau:persona", onChange);
    return () => window.removeEventListener("noyau:persona", onChange);
  }, []);
  return { persona, technical: isTechnicalPersona(persona) };
}
