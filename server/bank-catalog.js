// SPDX-License-Identifier: AGPL-3.0-only
// Banks offered for Enable Banking connections. Override per instance with .data/finance-banks.json:
// [{ "id": "mybank", "name": "My Bank", "access": "DSP2 via agrégateur", "pattern": "my\\s*bank" }]
const DSP2 = "DSP2 via agrégateur";
export const DEFAULT_BANKS = [
  { id: "bnp-paribas", name: "BNP Paribas", access: DSP2, pattern: /bnp\s*paribas/i },
  { id: "societe-generale", name: "Société Générale", access: DSP2, pattern: /soci[ée]t[ée]\s+g[ée]n[ée]rale/i },
  { id: "credit-agricole", name: "Crédit Agricole", access: DSP2, pattern: /cr[ée]dit\s+agricole/i },
  { id: "lcl", name: "LCL", access: DSP2, pattern: /^lcl\b|cr[ée]dit\s+lyonnais/i },
  { id: "caisse-epargne", name: "Caisse d’Épargne", access: DSP2, pattern: /caisse\s+d.?[ée]pargne/i },
  { id: "banque-populaire", name: "Banque Populaire", access: DSP2, pattern: /banque\s+populaire/i },
  { id: "credit-mutuel", name: "Crédit Mutuel", access: DSP2, pattern: /cr[ée]dit\s+mutuel/i },
  { id: "banque-postale", name: "La Banque Postale", access: DSP2, pattern: /banque\s+postale/i },
  { id: "boursobank", name: "BoursoBank", access: DSP2, pattern: /boursorama|bourso\s*bank/i },
  { id: "fortuneo", name: "Fortuneo", access: DSP2, pattern: /fortuneo/i },
  { id: "hello-bank", name: "Hello bank!", access: DSP2, pattern: /hello\s*bank/i },
  { id: "revolut", name: "Revolut", access: "Open Banking via agrégateur", pattern: /^revolut\b/i },
  { id: "n26", name: "N26", access: "Open Banking via agrégateur", pattern: /^n26\b/i },
  { id: "qonto", name: "Qonto", access: DSP2, pattern: /^qonto\b/i },
];

let banks = DEFAULT_BANKS;

export function setBanks(list) {
  const compiled = (Array.isArray(list) ? list : []).filter((bank) => bank?.id && bank?.pattern).map((bank) => {
    try {
      const pattern = bank.pattern instanceof RegExp ? bank.pattern : new RegExp(String(bank.pattern), "i");
      return { id: String(bank.id), name: String(bank.name || bank.id), access: String(bank.access || DSP2), pattern };
    } catch { return null; }
  }).filter(Boolean);
  banks = compiled.length ? compiled : DEFAULT_BANKS;
}

export const bankList = () => banks.map(({ id, name, access }) => ({ id, name, access }));
export const bankPatterns = () => Object.fromEntries(banks.map(({ id, pattern }) => [id, pattern]));
