// SPDX-License-Identifier: AGPL-3.0-only
// The proposal kinds a screen can confirm: every voice-proposals/<kind>.js exporting `proposal` is picked up (a feature adds a file).
// Vite rewrites the glob at build time; under node it throws and tests register their own kinds.
const FOUND = (() => { try { return Object.values(import.meta.glob(["./*.js", "!./*.test.js", "!./index.js"], { eager: true })).map((module) => module.proposal).filter(Boolean); } catch { return []; } })();
const KINDS = new Map(FOUND.map((proposal) => [proposal.kind, proposal]));

export const proposalFor = (kind) => KINDS.get(kind) || null;
export const registerProposal = (proposal) => { KINDS.set(proposal.kind, proposal); };
