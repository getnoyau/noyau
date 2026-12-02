# Audit de sécurité client et distribution — 28 novembre 2026

## Périmètre et limites

Revue ciblée du client web, du service worker, des paramètres natifs, de l'application Electron, de l'installation, des workflows et des dépendances. Cette revue n'est ni un pentest exhaustif ni une validation de publication. Les points restant à qualifier ne sont pas décrits ici de manière exploitable. Aucune donnée de `.data` n'a été inspectée. Aucun déploiement n'a été effectué.

## Corrections

- **Élevée — Electron :** le pont de connexion est réservé au cadre principal de la page de connexion exacte ; les navigations vers d'autres fichiers locaux sont refusées.
- **Moyenne — Electron :** un lien externe de changement de serveur exige une confirmation ; les certificats locaux non reconnus suivent également la procédure de confiance avec empreinte épinglée.
- **Élevée potentielle — service worker :** les réponses non explicitement publiques ne sont plus mises en cache ; seul le point d’entrée statique public est enregistré comme coquille hors ligne, sans identifiants. Les ressources compilées sont limitées aux noms hachés. Les anciens caches versionnés sont supprimés lors de l'activation.

- **Moyenne — CI :** actions GitHub épinglées à des commits immuables et permissions des workflows CI et installation limitées à la lecture du dépôt.

## Points restant à traiter ou qualifier

- **Élevée potentielle — authentification :** les jetons accessibles au JavaScript et certains transports de médias nécessitent une évolution coordonnée client/serveur. Signalé à l'agent Sécu·serveur.
- **Moyenne — dépendances :** `npm audit` indique deux alertes modérées liées à `pptx-preview` et ECharts. Une migration compatible et des tests de présentations sont nécessaires ; ne pas imposer à l'aveugle une version majeure incompatible.
- **Moyenne — chaîne d'approvisionnement :** revoir les permissions du workflow CLA et ses événements privilégiés avant ouverture publique.
- **Moyenne — installation :** certains chemins exécutent des scripts téléchargés sans contrôle d'intégrité autonome. Prévoir une distribution versionnée et vérifiée.
- **Moyenne — environnement de travail :** l'environnement hérité des processus de l'audit désactive la vérification TLS de Node ; l'orchestrateur a été alerté. L'audit npm a également été relancé avec vérification TLS activée.
- **À qualifier :** politique CSP/Trusted Types et protection anti-cadrage côté serveur ; flux complets WebView et schémas natifs ; absence de données personnelles dans tous les exports ; dépendances abandonnées ; comportement visuel de la boîte de dialogue Electron. La recherche de motifs de secrets courants sur les fichiers suivis n'a rien trouvé, ce qui ne garantit pas l'absence de secrets. `gitleaks` n'était pas disponible.

## Éléments observés

Android désactive les sauvegardes et le trafic HTTP en clair par défaut ; le fournisseur de fichiers n'est pas exporté. Le rendu Mermaid utilise le mode strict ; l'iframe des plugins est sandboxée sans même origine. Ces observations ne constituent pas une preuve d'absence de vulnérabilités. Le script d'export comporte des exclusions et une recherche de données sensibles, mais son résultat n'a pas été validé sur des données réelles.

L’audit npm du paquet Electron ne signale aucune vulnérabilité connue à la date de la revue. Les tests automatisés, la compilation et les vérifications effectuées sont détaillés dans les rapports de lots transmis à l'orchestrateur. Toute publication open source reste soumise à une revue complète et à un feu vert explicite.
