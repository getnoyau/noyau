// SPDX-License-Identifier: AGPL-3.0-only
// CSP for SVG and HTML served from user or agent files: nothing inside can run or reach the origin.
export const SVG_SANDBOX = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox";
