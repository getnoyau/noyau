// SPDX-License-Identifier: AGPL-3.0-only
// Apart from the accounts screen: the engine list of the first bundle shows it too.
export const Chip = ({ ok, warn, danger, children }) => <span className={`setup-chip${ok ? " ok" : warn ? " warn" : danger ? " danger" : ""}`}>{children}</span>;
