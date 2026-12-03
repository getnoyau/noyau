// SPDX-License-Identifier: AGPL-3.0-only
export function sameSnapshotScope(expected, actual) { return Boolean(expected?.profile && expected.profile === actual?.profile && expected.server === actual?.server); }
