// SPDX-License-Identifier: AGPL-3.0-only
// What a window's title says its page does: a net under the agent's own declaration, for the pages where one click pays or
// closes an account. A word that is also common elsewhere is left out ("Caisse d'Épargne", "Zahlen", "betaalbaar").
const PAY = {
  en: "checkout|payment|pay now|billing",
  fr: "paiements?|payer|facturation|(?:passer|valider|finaliser) (?:la |ma |votre )?commande|passer (?:à la |en )caisse",
  de: "kasse|zahlung\\p{L}*|bezahl(?:en|ung)|abrechnung|rechnungsadresse|bestellung (?:aufgeben|abschließen|abschliessen)|(?:jetzt|zahlungspflichtig) (?:kaufen|bestellen)",
  es: "pagos?|pagar|facturación|(?:finalizar|completar|confirmar) (?:la |tu |su )?compra|(?:tramitar|realizar|finalizar) (?:el |tu |su )?pedido",
  it: "pagament[oi]|pagare|paga (?:ora|adesso)|fatturazione|(?:vai )?alla cassa|(?:completa|concludi|conferma) (?:l['’]|il tuo )?(?:ordine|acquisto)",
  pt: "pagamentos?|pagar|faturamento|faturação|(?:finalizar|concluir|confirmar) (?:a |o |sua |seu )?(?:compra|pedido|encomenda)",
  nl: "afrekenen|betaling(?:en)?|betalen|betaal(?:methoden?|wijzen?|gegevens|pagina)|facturering|bestelling (?:plaatsen|afronden)|naar (?:de )?kassa",
};
const DELETE_ACCOUNT = {
  en: "(?:delete|close) (?:your |my |this |the )?account|account (?:deletion|closure)",
  fr: "(?:supprimer|fermer|clôturer) (?:le |mon |votre |ton |ce |un )?compte|(?:suppression|fermeture|clôture) (?:du |de (?:mon |votre |ton )?)compte",
  de: "(?:\\p{L}*konto|account) (?:endgültig |dauerhaft )?(?:löschen|schließen|schliessen|kündigen)|\\p{L}*(?:konto|account)-?löschung|löschung (?:des|deines|ihres|meines) \\p{L}*(?:kontos|accounts)",
  es: "(?:eliminar|borrar|cerrar) (?:la |mi |tu |su |esta |una )?cuenta|(?:eliminación|cierre) de (?:la |mi |tu |su )?cuenta",
  it: "(?:elimina|eliminare|cancella|cancellare|chiudi|chiudere) (?:l['’]|(?:il |questo )?(?:mio |tuo |suo )?)(?:account|conto)|(?:eliminazione|cancellazione|chiusura) (?:dell['’]|del (?:mio |tuo |suo )?)(?:account|conto)",
  pt: "(?:excluir|eliminar|apagar|encerrar) (?:a |esta )?(?:minha |sua |tua )?conta|(?:exclusão|eliminação|encerramento) (?:da |de )(?:minha |sua |tua )?conta",
  nl: "account (?:definitief )?(?:verwijderen|opheffen|sluiten|opzeggen)|verwijder (?:je |jouw |mijn |uw |dit )?account",
};
// \b only knows ASCII letters.
const wholeWords = (names) => new RegExp(`(?<![\\p{L}\\p{N}_])(?:${Object.values(names).join("|")})(?![\\p{L}\\p{N}_])`, "iu");
const TITLE_KINDS = [["pay", wholeWords(PAY)], ["delete", wholeWords(DELETE_ACCOUNT)]];

export function kindOfTitle(title) {
  const text = String(title || "").normalize("NFC").replace(/\s+/g, " ");
  return TITLE_KINDS.find(([, pattern]) => pattern.test(text))?.[0] || null;
}
