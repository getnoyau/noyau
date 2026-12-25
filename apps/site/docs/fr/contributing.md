# Contribuer à Noyau

Merci de votre intérêt. Les signalements de bugs, les correctifs et les fonctionnalités ciblées sont les bienvenus.

## Avant de commencer

- Pour tout ce qui dépasse un petit correctif, ouvrez d'abord une issue pour vous mettre d'accord sur l'approche.
- Noyau est publié sous [AGPL-3.0-only](LICENSE) et est aussi proposé sous une [licence commerciale](docs/legal/COMMERCIAL.md). Pour que cela soit possible, chaque contributeur signe une fois le [Contributor License Agreement](docs/legal/CLA.md) : un bot vous le demande lors de votre première pull request. Vous conservez le droit d'auteur sur votre travail.
- Si vous contribuez pour votre employeur, demandez-lui d'abord de signer la version pour les entités (voir [CLA.md](docs/legal/CLA.md#5-contributing-for-an-employer)).
- Le nom et le logo de Noyau sont couverts par la [politique de marque](docs/legal/TRADEMARK.md) : les forks sont les bienvenus sous un autre nom.

## Installation

```bash
git clone https://github.com/getnoyau/noyau.git
cd noyau
npm ci --include=dev
npm run dev
```

L'application tourne sur <http://localhost:4242>. Utilisez `PORT` et `NOYAU_DATA_DIR` pour lancer une instance de test à côté de votre instance réelle sans toucher à ses données.

## Pull requests

- Un seul sujet par pull request, avec une courte description du pourquoi.
- `npm test` et `npm run build` doivent réussir ; ajoutez ou mettez à jour des tests pour le comportement que vous modifiez (`node --test` à côté du service, specs Playwright dans `e2e/` pour l'interface).
- Incrémentez la version SemVer dans `package.json` et `package-lock.json`.
- Préférez de nouveaux petits fichiers plutôt que d'agrandir `apps/server/index.js` ou `apps/web/src/main.jsx` ; n'y gardez que de courts points d'accroche.
- Les textes de l'interface sont écrits en français, avec leur traduction anglaise dans `apps/web/src/locales/en.json`.
- Les commentaires expliquent un pourquoi non évident, en une ligne.
- Les fichiers source commencent par une ligne de licence, `// SPDX-License-Identifier: AGPL-3.0-only` (ou `/* … */` en CSS, `#` dans les scripts shell) ; ajoutez-la aux nouveaux fichiers.

## Ne jamais committer

- Des secrets de quelque nature que ce soit (clés API, jetons, certificats, fichiers `.env`), même dans les tests : construisez de fausses valeurs pour que les scanners ne puissent pas les prendre pour de vraies.
- Des données d'exécution (`.data/`), des bases de données, des logs, des sorties de build (`dist/`) ou des informations personnelles.

## Sécurité

Merci de signaler les vulnérabilités en privé via les avis de sécurité GitHub (security advisories) du dépôt plutôt que dans une issue publique.
