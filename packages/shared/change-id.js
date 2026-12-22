// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// A change that adds something each time it runs carries an id: sent twice, the server runs it once.
export const CHANGE_ID_HEADER = "X-Noyau-Change";
export const CHANGE_ID = /^[A-Za-z0-9-]{8,64}$/;

const RUNS_ONCE = /^\/api\/(?:todos(?:\/folders|\/columns|\/[^/]+\/comments)?|notes|plugins\/[^/]+\/actions\/[^/]+)$/;
/** @param {string} method @param {string} path */
export const runsOnce = (method, path) => method === "POST" && RUNS_ONCE.test(String(path).split("?")[0]);

export const newChangeId = () => globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
