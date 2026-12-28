// SPDX-License-Identifier: AGPL-3.0-only
// What a button of a social site is, from its whole label, in the four languages of Noyau. Closed lists: a label that is not here is not
// clicked, and its comment stays in the list. A name or a count is allowed only where a site shows one. Pure.
const COUNT = "\\d{1,3}(?:[.,\\s]?\\d{1,3}){0,3}\\s?(?:k|m|b|mio\\.?|mrd\\.?|tsd\\.?|mil|md)?";
const NAME = "@?[\\p{L}\\p{N}_][\\p{L}\\p{N}_.\\-]{0,29}(?: [\\p{L}\\p{N}_.\\-]{1,30}){0,3}";

// N: a count, @: a name. The rest is taken letter for letter.
const compile = (labels) => new RegExp(`^(?:${labels.map((label) => label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replaceAll("N", COUNT).replaceAll("@", NAME)).join("|")})$`, "iu");
const lower = (labels) => labels.map((label) => label.replace(/[^N@]/g, (char) => char.toLowerCase()));

const OPENS_FIELD = compile(lower([
  "reply", "comment", "comments", "N comments", "N comment", "reply to @", "reply to @'s comment", "replying to @", "add a comment", "add comment", "add a reply", "write a comment", "write a reply", "leave a comment", "comment as @", "reply as @", "post your reply", "join the conversation", "read or add comments", "read or add comments N comments", "N replies. reply", "N reply. reply",
  "répondre", "commenter", "commentaire", "commentaires", "N commentaires", "N commentaire", "répondre à @", "répondre au commentaire de @", "ajouter un commentaire", "ajoutez un commentaire", "ajouter une réponse", "écrire un commentaire", "écrivez un commentaire", "laisser un commentaire", "commenter en tant que @", "répondre en tant que @", "postez votre réponse", "N réponses. répondre", "N réponse. répondre",
  "responder", "comentar", "comentario", "comentarios", "N comentarios", "N comentario", "responder a @", "responder al comentario de @", "añadir un comentario", "añade un comentario", "agregar un comentario", "agrega un comentario", "escribe un comentario", "escribir un comentario", "deja un comentario", "comentar como @", "responder como @", "postea tu respuesta", "N respuestas. responder", "N respuesta. responder",
  "antworten", "kommentieren", "kommentar", "kommentare", "N kommentare", "N kommentar", "@ antworten", "auf kommentar von @ antworten", "auf den kommentar von @ antworten", "kommentar hinzufügen", "kommentar schreiben", "schreibe einen kommentar", "kommentar verfassen", "als @ kommentieren", "als @ antworten", "poste deine antwort", "N antworten. antworten", "N antwort. antworten",
]));

// Shows more of a post or of its comments, and changes nothing. A bare "More" is the site's menu.
const SHOWS_MORE = compile(lower([
  "see more", "show more", "read more", "view more", "load more", "…more", "...more", "… more", "... more", "…see more", "...see more", "see translation", "show translation", "translate", "see original", "show original", "show all", "view all", "view comments", "show comments", "view all comments", "view more comments", "show more comments", "load more comments", "see more comments", "view previous comments", "view all N comments", "view N more comments", "view N comments", "N replies", "N reply", "view replies", "show replies", "view all replies", "view more replies", "show more replies", "load more replies", "show additional replies", "view N replies", "view N reply", "view all N replies", "view N more replies", "view N more reply", "view replies (N)", "N more replies", "N more reply", "sort by", "sort comments", "newest first", "newest", "top comments", "most relevant", "all comments",
  "voir plus", "afficher plus", "lire la suite", "lire plus", "…plus", "...plus", "… plus", "... plus", "…voir plus", "...voir plus", "voir la traduction", "afficher la traduction", "traduire", "voir l'original", "afficher l'original", "tout afficher", "voir tout", "voir les commentaires", "afficher les commentaires", "voir tous les commentaires", "voir plus de commentaires", "afficher plus de commentaires", "charger plus de commentaires", "voir les N commentaires", "voir N autres commentaires", "afficher N autres commentaires", "N réponses", "N réponse", "voir les réponses", "afficher les réponses", "voir plus de réponses", "afficher plus de réponses", "voir les N réponses", "voir N réponses", "voir N réponse", "afficher N réponses", "afficher les N réponses", "voir les réponses (N)", "voir N autres réponses", "afficher N autres réponses", "trier par", "les plus récents", "les plus récents d'abord", "top des commentaires", "les plus pertinents", "tous les commentaires",
  "ver más", "mostrar más", "leer más", "cargar más", "…más", "...más", "… más", "... más", "…ver más", "...ver más", "ver traducción", "mostrar traducción", "traducir", "ver original", "mostrar original", "mostrar todo", "ver todo", "ver comentarios", "mostrar comentarios", "ver todos los comentarios", "ver más comentarios", "mostrar más comentarios", "cargar más comentarios", "ver los N comentarios", "ver N comentarios más", "N respuestas", "N respuesta", "ver respuestas", "mostrar respuestas", "ver más respuestas", "mostrar más respuestas", "ver las N respuestas", "ver N respuestas", "ver N respuesta", "mostrar N respuestas", "ver respuestas (N)", "ver N respuestas más", "mostrar N respuestas más", "ordenar por", "más recientes", "más recientes primero", "mejores comentarios", "más relevantes", "todos los comentarios",
  "mehr anzeigen", "mehr ansehen", "mehr laden", "weiterlesen", "…mehr", "...mehr", "… mehr", "... mehr", "…mehr anzeigen", "...mehr anzeigen", "übersetzung anzeigen", "übersetzen", "original anzeigen", "alle anzeigen", "alle ansehen", "kommentare anzeigen", "kommentare ansehen", "alle kommentare anzeigen", "alle kommentare ansehen", "weitere kommentare anzeigen", "weitere kommentare ansehen", "mehr kommentare anzeigen", "alle N kommentare anzeigen", "alle N kommentare ansehen", "N weitere kommentare anzeigen", "N antworten", "N antwort", "antworten anzeigen", "antworten ansehen", "weitere antworten anzeigen", "mehr antworten anzeigen", "alle N antworten anzeigen", "alle N antworten ansehen", "N antworten anzeigen", "N antworten ansehen", "N antwort ansehen", "antworten ansehen (N)", "N weitere antworten anzeigen", "N weitere antworten ansehen", "sortieren nach", "neueste zuerst", "neueste", "top-kommentare", "relevanteste", "alle kommentare",
]));

const PUBLISH = compile(lower([
  "post", "post reply", "post comment", "reply", "comment", "send", "publish", "publier", "répondre", "commenter", "envoyer", "poster", "publicar", "responder", "comentar", "enviar", "posten", "antworten", "kommentieren", "senden", "veröffentlichen",
]));

// Beginnings of words. One of them anywhere, even inside a name, and the label is refused: the comment waits, which costs little.
const ACTS = new RegExp(`(?<![\\p{L}])(?:${[
  "(?:un)?like", "dislike", "delete", "remove", "hide", "report", "block", "unblock", "ban", "(?:un)?pin", "(?:un)?mute", "(?:un)?follow", "(?:un)?subscrib", "share", "repost", "save", "accept", "allow", "agree", "approve", "edit", "buy", "pay", "log ?out", "log ?in", "sign",
  "j['’ ]?aime", "aimer", "supprim", "retir", "effac", "masqu", "cacher", "signal", "bloqu", "débloqu", "épingl", "désépingl", "suivre", "abonn", "désabonn", "s['’]abonn", "partag", "republi", "enregistr", "sauvegard", "accept", "autoris", "approuv", "modifi", "achet", "pay", "connex", "connect", "déconnect",
  "me gusta", "elimin", "borr", "quit", "ocult", "denunci", "bloque", "desbloque", "fij", "desfij", "silenci", "seguir", "suscri", "compart", "republic", "guard", "acept", "permit", "aprob", "edit", "compr", "pag", "inici",
  "gefällt", "lösch", "entfern", "verberg", "ausblend", "meld", "blockier", "entblock", "anpinn", "anheft", "fixier", "stumm", "folg", "entfolg", "abonnier", "teil", "speicher", "akzeptier", "zulass", "zustimm", "erlaub", "bearbeit", "kauf", "bezahl", "anmeld", "abmeld",
].join("|")})`, "iu");

const CANCEL = compile(["cancel", "annuler", "cancelar", "abbrechen"]);

const clean = (label) => String(label ?? "").normalize("NFC").replace(/[\s\u200b\ufeff]+/g, " ").replace(/’/g, "'").trim().replace(/(?<=[\p{L}\p{N}])\s?(?:…|\.\.\.)$/u, "");

export const isActing = (label) => ACTS.test(clean(label));
export const showsMore = (label) => SHOWS_MORE.test(clean(label)) && !isActing(label);
export const opensField = (label) => OPENS_FIELD.test(clean(label)) && !isActing(label);
export const isCancel = (label) => CANCEL.test(clean(label));
export const isPublish = (label) => PUBLISH.test(clean(label));
