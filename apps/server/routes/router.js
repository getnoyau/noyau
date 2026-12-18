// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
import express from "express";

// Routers default to case-insensitive, non-strict matching; mirror the app so /api/AGENT-TOOLS or a trailing slash reach no route.
export function createRouter() {
  return express.Router({ caseSensitive: true, strict: true });
}
