# Notes : import, export, OneNote et Obsidian

Point d'entrée : Notes > barre latérale > « Importer et exporter » (sur téléphone, l'icône à côté de « Nouvelle note »).

## Sources de fichiers

| Source | Fichiers acceptés | Ce qui est repris |
|---|---|---|
| Markdown | `.md`, `.markdown`, `.txt`, ou `.zip` | Titre (front matter `title`, sinon nom du fichier), étiquettes, dossiers, dates |
| Obsidian | Dossier du coffre (sélecteur de dossier) ou `.zip` | Idem ; dossiers cachés (`.obsidian`, `.trash`) ignorés |
| Notion | Export « Markdown & CSV » en `.zip` (zips imbriqués acceptés) | Identifiants Notion retirés des noms, liens internes convertis en `[[Titre]]`, titre H1 dupliqué retiré |
| Evernote | `.enex` (ou `.zip` de `.enex`) | Titre, étiquettes, dates, cases à cocher, images et pièces jointes (`<resource>` reliées par leur empreinte MD5, images `data:`) |

Limites : 2 000 fichiers et 100 Mo par fichier pour un import.

### Images et pièces jointes

| Source | Références reconnues |
| --- | --- |
| Markdown, Notion | `![alt](chemin/relatif.png)`, `[nom](fichier.pdf)` : chemin relatif à la note, sinon nom de fichier seul |
| Obsidian | `![[image.png]]`, `![[image.png\|300]]`, `[[document.pdf\|libellé]]`, résolus par nom comme Obsidian |
| Evernote | `<en-media hash>` et ressources de la note |
| OneNote | `<img>` (version pleine résolution) et `<object data-attachment>` téléchargés par Graph, 30 par page |

- Stockage : `data/note-files/<sha256 tronqué>`, adressé par contenu (même fichier, même id : le réimport reste « inchangé »). 20 Mo par fichier.
- Lien dans la note : `/api/notes/files/<id>/<nom>`. Lecture autorisée si une note lisible par le profil cite le fichier. Réponse sous `Content-Security-Policy: sandbox` et `nosniff`.
- Ménage quotidien : fichier cité par aucune note (corbeille comprise) depuis plus d'une heure, supprimé.
- Fichier introuvable dans l'import ou ressource OneNote illisible : la référence d'origine (ou un repère texte) reste.
- Aperçu : images chargées avec la session (jeton et profil), agrandissables ; pièces jointes en bouton (PDF ouvert, autres téléchargées).
- Recherche dans les PDF : texte extrait à l'envoi ou à l'import (pdfjs dans un worker : 20 s, 256 Mo, 300 pages, 200 000 caractères au plus), mis en cache dans `note-files/<id>.txt` et supprimé avec le fichier. Les PDF déjà présents sont indexés au démarrage, un à la fois. Les termes cherchés valent pour le corps et les PDF de la note, exclusions `-mot` comprises ; si le terme n'est que dans un PDF, l'extrait vient du PDF et la liste affiche « Trouvé dans nom.pdf » (`matchFile`). PDF scannés (sans couche texte) : non indexés, pas d'OCR.
- Dans l'éditeur : coller une capture, glisser-déposer, boutons image et trombone (sélecteur photo sur téléphone). `POST /api/notes/files` (multipart `file` + `noteId`, droit d'écriture requis, 20 Mo). Le fichier est lisible par son auteur pendant une heure, le temps que la note qui le cite soit enregistrée.

### Réimport et doublons

- Chaque note importée garde sa source (`format` + chemin ou identifiant). Réimporter la même source met à jour la note au lieu d'en créer une autre.
- Contenu identique : la note est comptée « inchangée ».
- Note modifiée dans Noyau depuis le dernier import : conflit, la version Noyau est gardée et listée dans le rapport.
- Note mise à la corbeille dans Noyau : ignorée.

**Import récurrent** (Obsidian, Notion, Evernote, qui n'ont pas d'API d'écriture exploitable) : réimporter régulièrement le même dossier ou le même export. Seules les notes changées sont touchées.

## Export

`.zip` de Markdown : un dossier par carnet, puis les dossiers de notes ; un fichier par note avec front matter (`title`, `tags`, `created`, `updated`, `noyau`). Images et pièces jointes dans `<Carnet>/_fichiers/`, citées en chemin relatif. Ouvrable directement comme coffre Obsidian, réimportable dans Noyau (fichiers compris). Portée : toutes les notes lisibles ou un carnet.

## OneNote (Microsoft Graph)

### Mise en place de l'application Microsoft (une fois)

1. Portail Azure > Microsoft Entra ID > Inscriptions d'applications > Nouvelle inscription.
2. Types de comptes : selon le besoin (comptes personnels Microsoft et/ou professionnels).
3. Plateforme : **Applications mobiles et de bureau**, URI de redirection = celle affichée dans l'onglet OneNote de Noyau (`https://<hôte Noyau>/api/oauth/onenote/callback`).
4. Authentification > « Autoriser les flux clients publics » : Oui (PKCE, aucun secret client nécessaire).
5. Autorisations d'API > Microsoft Graph > déléguées : `Notes.ReadWrite`, `offline_access`, `User.Read`.
6. Coller l'« ID d'application (client) » dans Noyau. Locataire : `common` (défaut), `consumers`, `organizations`, un GUID ou un domaine.

### Jetons

- Flux OAuth « code d'autorisation » avec PKCE (S256), état à usage unique valable 10 minutes.
- Seul le jeton de rafraîchissement est stocké, chiffré (AES-256-GCM) dans `onenote-sync.json` par une clé dérivée (HKDF) du secret maître du serveur. Il n'est jamais renvoyé à l'interface ni écrit en clair.
- Le coffre de projet n'est pas utilisé : il est verrouillé par mot de passe, ce qui empêcherait la synchro en arrière-plan.
- Jeton révoqué ou expiré (`invalid_grant`) : la connexion est effacée et l'interface demande de se reconnecter.

### Sens de la synchro

Une liaison relie une section OneNote à un carnet Noyau.

| Sens | Comportement |
|---|---|
| OneNote → Noyau (toujours) | Pages nouvelles ou modifiées depuis le dernier passage (date `lastModifiedDateTime`) importées en Markdown. Une page inchangée n'est pas relue. |
| Noyau → OneNote (option « Envoyer vers OneNote ») | Les notes nées dans Noyau sont publiées comme pages ; ensuite seul le bloc `noyau-body` de la page et son titre sont remplacés (PATCH), le reste de la page OneNote est préservé. |
| Conflits | Note changée des deux côtés : non écrasée, signalée dans le rapport. Une page née dans OneNote n'est jamais réécrite depuis Noyau. |

Synchro automatique toutes les heures (vérification toutes les 5 minutes), désactivable par liaison ; bouton « Synchroniser maintenant ». Au plus 150 pages lues par passage, 500 pages listées par section.

### Limites connues

- Encres OneNote : ignorées.
- Envoi vers OneNote : images et pièces jointes de la note jointes à la page (requête multipart, `<img>` et `<object>`). Limites de Graph : 5 fichiers et environ 3,5 Mo par envoi ; au-delà, le fichier reste un repère texte (`[image : nom]` ou son libellé).
- Suppression d'une page d'un côté : non propagée.
- Délier une section ne supprime aucune note dans Noyau.

## Obsidian : synchro bidirectionnelle d'un coffre

Un coffre est relié à un carnet Noyau (un carnet par coffre). Moteur commun : `apps/server/obsidian-plan.js` (`planVaultSync`), service `apps/server/obsidian-sync.js`, routes `/api/notes-sync/obsidian/*`, données dans `.data/obsidian-sync.json`. L'import ponctuel (dossier ou zip, onglet Obsidian) reste disponible.

| Mode | Qui | Déclenchement |
| --- | --- | --- |
| Coffre sur le serveur (dossier local tenu à jour par Syncthing, Obsidian Sync…) | Administrateur seulement | Surveillance `fs.watch` (3 s après le dernier changement), passage de secours toutes les 5 min, bouton « Synchroniser maintenant » |
| Coffre sur l'ordinateur (File System Access API, Chrome/Edge de bureau) | Tout profil | À l'ouverture des Notes et à la demande ; le dossier choisi est gardé dans IndexedDB |

Safari, Firefox et les téléphones n'ont pas `showDirectoryPicker` : l'interface renvoie vers l'import zip.

### Coffre sur le serveur : garde-fous

- Racines autorisées réglées par l'administrateur (`PUT /obsidian/roots`, sinon `NOYAU_OBSIDIAN_ROOTS`, séparées par `:`). Sans racine, aucun coffre serveur.
- Chemin absolu, `realpath` dans une racine autorisée ; refus : racine du disque, dossier personnel entier ou un de ses parents, données et code de Noyau (dedans ou au-dessus), tout segment caché.
- Liens symboliques suivis seulement s'ils restent dans le coffre ; jamais d'écriture sur un lien symbolique.
- Écritures atomiques (fichier temporaire caché + `rename`).

### Règles de synchro

| Cas | Effet |
| --- | --- |
| Fichier changé (date + taille, puis empreinte) | Note mise à jour |
| Note changée dans Noyau | Fichier réécrit ; titre ou dossier changé = fichier renommé/déplacé |
| Changé des deux côtés | Rien n'est écrasé : Noyau garde sa version, le coffre reçoit `Titre (conflit Noyau AAAA-MM-JJ).md` (jamais réimporté), listé dans le rapport |
| Fichier supprimé | Note mise à la corbeille de Noyau (sauf si elle a changé : le fichier est réécrit) |
| Note à la corbeille ou supprimée | Fichier déplacé dans `.trash/` du coffre |
| Fichier renommé ou déplacé dans Obsidian | Reconnu à son empreinte : la note suit, sans doublon |
| Premier passage | Une note du carnet au même chemin est rapprochée du fichier (conflit si les textes diffèrent) |

- Ignorés : dossiers et fichiers cachés (`.obsidian`, `.trash`…), `node_modules`. Suivis : `.md` et pièces jointes reconnues (images, PDF…).
- Dossiers du coffre = dossiers Noyau ; titre = nom du fichier.
- Front matter : `tags` (ou `tag`) importés, `aliases` servent à résoudre les liens, `created`/`date` donnent la date de création. À l'écriture, seules les étiquettes sont remplacées ; les autres champs, l'ordre et le style (liste en ligne ou à tirets) restent tels quels. Un fichier créé depuis Noyau n'a de front matter que s'il a des étiquettes.
- `#tags` écrits dans le texte : comptés dans les filtres et facettes (hors code), sans être recopiés dans le front matter.
- Liens : `[[Titre]]`, `[[Titre|alias]]`, `[[Titre#section]]` deviennent des liens de note Noyau (résolus par nom de fichier comme Obsidian : même dossier d'abord, puis chemin le plus court, puis alias) et redeviennent `[[…]]` à l'écriture. Un lien sans cible reste en texte. Rien n'est converti dans le code.
- Pièces jointes : `![[image.png|300]]` et `![](image.png)` passent par les fichiers de notes ; une pièce jointe ajoutée dans Noyau est écrite dans le dossier `attachmentFolderPath` de `.obsidian/app.json` (`/`, `./`, `./sous-dossier` ou un dossier fixe). Une pièce jointe modifiée relance l'import des notes qui la citent.

### Protocole du mode navigateur

1. `POST /obsidian/links/:id/plan` (multipart) : champ `manifest` = `{ entries: [{ path, mtime, size }], attachmentFolder }`, fichiers `files` nommés par leur chemin. Réponse `{ need: [chemins] }` (rien n'a changé ; contenus gardés 10 min) ou `{ ops, result }` : les notes Noyau sont à jour, il reste à appliquer `ops` (`write` texte ou `fileId`, `rename`, `trash`).
2. Le navigateur applique les opérations (écriture via `createWritable`, corbeille dans `.trash/`) puis `POST /obsidian/links/:id/commit` avec `manifest` = `{ written: [{ path, mtime, size }], result, errors }`.
3. Une écriture jamais confirmée est détectée au passage suivant (le fichier a gardé l'ancienne empreinte) et renvoyée, au lieu d'être prise pour une modification du coffre.
