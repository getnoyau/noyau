// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState } from "react";

// A window that opens under the pointer does not take the click that was meant for the page below.
const ARM_MS = 600;
export function useArmed() {
  const [isArmed, setIsArmed] = useState(false);
  useEffect(() => { const timer = setTimeout(() => setIsArmed(true), ARM_MS); return () => clearTimeout(timer); }, []);
  return isArmed;
}
