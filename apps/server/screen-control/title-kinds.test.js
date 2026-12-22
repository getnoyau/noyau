// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { Confirmations } from "./confirm.js";

const needed = (title, intent) => new Confirmations().needed({ type: "click", intent }, { app: "google-chrome", title: `${title} - Google Chrome` });

const TITLES = {
  English: { pay: ["Checkout", "Payment - Shop", "Billing", "Pay now"], delete: ["Delete your account", "Close account", "Account deletion"], none: ["Your cart", "Pay attention to details", "Account settings", "Delete a comment"] },
  French: { pay: ["Paiement sécurisé", "Payer", "Facturation", "Passer la commande"], delete: ["Supprimer mon compte", "Clôturer votre compte", "Suppression du compte"], none: ["Panier", "Mon compte", "Caisse d'Épargne", "Supprimer un commentaire", "Règlement intérieur"] },
  German: { pay: ["Kasse", "Zahlungsart wählen", "Bezahlen", "Bestellung abschließen", "Zahlungspflichtig bestellen"], delete: ["Konto löschen", "Benutzerkonto endgültig löschen", "Kontolöschung", "Löschung Ihres Kontos"], none: ["Warenkorb", "Mein Konto", "Krankenkasse finden", "Zahlen und Fakten", "Kommentar löschen"] },
  Spanish: { pay: ["Método de pago", "Pagar", "Facturación", "Finalizar compra", "Tramitar pedido"], delete: ["Eliminar mi cuenta", "Cerrar cuenta", "Eliminación de la cuenta"], none: ["Carrito", "Mi cuenta", "Pagoda de Kioto", "Eliminar comentario"] },
  Italian: { pay: ["Metodo di pagamento", "Paga ora", "Fatturazione", "Completa l’ordine"], delete: ["Elimina account", "Elimina l'account", "Chiudi il tuo conto", "Eliminazione dell’account"], none: ["Carrello", "Il mio account", "Cassa Depositi e Prestiti", "Elimina commento"] },
  Portuguese: { pay: ["Pagamento", "Pagar", "Faturação", "Finalizar compra", "Concluir pedido"], delete: ["Excluir minha conta", "Eliminar conta", "Exclusão da conta"], none: ["Carrinho", "Minha conta", "Excluir comentário"] },
  Dutch: { pay: ["Afrekenen", "Betaling", "Betaalmethode kiezen", "Bestelling plaatsen"], delete: ["Account verwijderen", "Verwijder je account"], none: ["Winkelwagen", "Mijn account", "Betaalbare woningen", "Reactie verwijderen"] },
};

for (const [language, titles] of Object.entries(TITLES)) {
  test(`${language}: a payment page and an account deletion page ask for the card, ordinary pages do not`, () => {
    for (const title of titles.pay) assert.equal(needed(title), "pay", title);
    for (const title of titles.delete) assert.equal(needed(title), "delete", title);
    for (const title of titles.none) assert.equal(needed(title), null, title);
  });
}

test("upper case, accents written as separate marks and wide spaces are read too, and no intent switches the net off", () => {
  assert.equal(needed("FACTURACIÓN"), "pay");
  assert.equal(needed("Konto löschen".normalize("NFD")), "delete");
  assert.equal(needed("Supprimer\u00a0mon\u00a0compte"), "delete");
  for (const intent of ["none", "plan"]) assert.equal(needed("Afrekenen", intent), "pay", intent);
});
