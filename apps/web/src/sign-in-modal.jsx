// SPDX-License-Identifier: AGPL-3.0-only
// Thin lazy wrapper so importing SignInModal never pulls setup-accounts.jsx or setup-guide.css into the initial bundle.
import React, { Suspense } from "react";
import { lazyPart } from "./lazy-component.jsx";

const SignInModalInner = lazyPart(() => import("./sign-in-modal-inner.jsx").then((m) => ({ default: m.SignInModalInner })));

export function SignInModal(props) {
  return <Suspense fallback={null}><SignInModalInner {...props} /></Suspense>;
}
