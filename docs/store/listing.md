# Fiche App Store et Play Store

Fiches remplies dans App Store Connect et Play Console le 2 décembre 2026 ; rien n'est soumis. Limites : nom et sous-titre 30 caractères, mots-clés 100, texte promotionnel 170, description courte Play 80 (vérifiées par `test/store-readiness.test.js`).

## Commun

| Champ | Valeur |
|---|---|
| Identifiant | `com.getnoyau.app` |
| Catégorie App Store | Outils de développement (secondaire : Productivité) |
| Catégorie Play | Productivité |
| Prix | Gratuit, sans publicité ; achat intégré facultatif : abonnement Noyau Connect mensuel (7,50 €) ou annuel (75 €) |
| URL d'assistance | https://getnoyau.com/support |
| Politique de confidentialité | https://getnoyau.com/privacy (texte : `privacy.md`) |
| Droits d'auteur | © 2026 Noyau |
| Classification | 4+ / PEGI 3 ; questionnaire : aucun contenu du développeur, le texte affiché vient du serveur de l'utilisateur et de ses agents |
| Compte de démonstration | « Essayer la démo » au premier écran ; Noyau Connect : compte de relecture à code fixe (`review-notes.md`) |

## Français

- **Nom :** Noyau: Agents IA
- **Sous-titre :** Agents de code auto-hébergés
- **Mots-clés :** agent,IA,code,auto-hébergé,terminal,tmux,serveur,développeur,open source,tâches,notes,VPN,git
- **Texte promotionnel :** Le centre de commande de vos agents de code IA auto-hébergés, dans votre poche : fils, diffs, approbations et alertes. Essayez la démo sans compte.
- **Description courte (Play) :** Le centre de commande de vos agents IA auto-hébergés, sur téléphone.

**Description :**

Noyau, c'est le centre de commande de vos agents IA, dans votre poche. L'application se connecte à votre serveur Noyau, l'espace de travail open source qui fait tourner vos agents de code sur votre propre machine : à la maison, ou de l'extérieur gratuitement avec votre VPN (WireGuard, Tailscale) ou votre propre tunnel. Vos données restent chez vous.

- Fils d'agents : lisez ce que font vos agents, répondez, relancez ou arrêtez-les.
- Accueil : agents qui attendent votre réponse, projets en cours et, si vous le souhaitez, l'usage de vos modèles.
- Projets, tâches et notes, avec une partie consultable hors ligne.
- Notifications quand un agent a besoin de vous.
- Face ID ou empreinte pour déverrouiller l'app.
- Connexion simple : sur le même Wi-Fi, l'app trouve votre ordinateur toute seule ; sinon, scannez le QR code affiché dans Noyau.
- En français, anglais, espagnol et allemand.

Pas encore de serveur ? Le bouton « Essayer la démo » ouvre l'application sur des données fictives, sans compte et sans rien envoyer. Noyau s'installe ensuite sur un ordinateur ou un serveur depuis getnoyau.com.

Noyau Connect (facultatif) : un abonnement mensuel ou annuel vous donne une adresse sécurisée pour joindre vos machines de partout, sans VPN ni port ouvert, avec les notifications. Dans l'application, le trafic est chiffré de bout en bout : le relais ne voit pas vos données (depuis un navigateur, il est protégé par TLS jusqu'au relais seulement). Votre VPN ou votre tunnel restent une option gratuite. Renouvellement automatique, résiliable à tout moment dans les réglages du store.

L'application ne contient ni publicité ni traceur. Elle ne parle qu'à votre serveur et, si vous l'activez, à Noyau Connect.

Conditions d'utilisation : https://getnoyau.com/terms
Confidentialité : https://getnoyau.com/privacy

## English

- **Name:** Noyau: AI Agents
- **Subtitle:** Self-hosted coding agents
- **Keywords:** agent,AI,coding,developer,self-hosted,terminal,tmux,server,open source,tasks,notes,VPN,git
- **Promotional text:** The command center for your self-hosted AI coding agents, in your pocket: readable threads, git diffs, approvals and alerts. Try the demo with no account.
- **Short description (Play):** The command center for your self-hosted AI coding agents, on your phone.

**Description:**

Noyau is the command center for your AI agents, in your pocket. The app connects to your Noyau server, the open source workspace that runs your coding agents on your own machine: at home, or remotely for free over your own VPN (WireGuard, Tailscale) or tunnel. Your data stays with you.

- Agent threads: read what your agents are doing, reply, restart or stop them.
- Home: agents waiting for your reply, active projects and, if you want, your model usage.
- Projects, tasks and notes, partly available offline.
- Notifications when an agent needs you.
- Face ID or fingerprint to unlock the app.
- Easy sign-in: on the same Wi-Fi the app finds your computer by itself; otherwise scan the QR code shown in Noyau.
- In English, French, Spanish and German.

No server yet? "Try the demo" opens the app on sample data, with no account and nothing sent anywhere. You can then install Noyau on a computer or server from getnoyau.com.

Noyau Connect (optional): a monthly or yearly subscription gives you a secure address to reach your machines from anywhere, with no VPN or open port, plus notifications. In the app, traffic is end-to-end encrypted: the relay never sees your data (from a web browser, it is protected by TLS up to the relay only). Your own VPN or tunnel stays a free option. Auto-renewing, cancel anytime in your store settings.

No ads, no trackers. The app only talks to your server and, if you turn it on, to the Noyau Connect relay.

Terms of use: https://getnoyau.com/terms
Privacy: https://getnoyau.com/privacy

## Español

- **Nombre:** Noyau: Agentes de IA
- **Subtítulo:** Agentes IA autoalojados
- **Palabras clave:** agente,IA,código,autoalojado,terminal,tmux,servidor,desarrollador,open source,tareas,notas,VPN
- **Texto promocional:** El centro de mando de tus agentes de código IA autoalojados, en tu bolsillo: hilos, diffs, aprobaciones y alertas. Prueba la demo sin cuenta.
- **Descripción breve (Play):** El centro de mando de tus agentes IA autoalojados, en tu móvil.

**Descripción:**

Noyau es el centro de mando de tus agentes de IA, en tu bolsillo. La app se conecta a tu servidor Noyau, el espacio de trabajo de código abierto que ejecuta tus agentes de programación en tu propia máquina: en casa, o desde fuera gratis con tu VPN (WireGuard, Tailscale) o tu propio túnel. Tus datos se quedan contigo.

- Hilos de agentes: lee lo que hacen tus agentes, responde, reinícialos o detenlos.
- Inicio: agentes que esperan tu respuesta, proyectos en curso y, si quieres, el uso de tus modelos.
- Proyectos, tareas y notas, en parte disponibles sin conexión.
- Notificaciones cuando un agente te necesita.
- Face ID o huella para desbloquear la app.
- Conexión sencilla: en la misma wifi, la app encuentra tu ordenador sola; si no, escanea el código QR que muestra Noyau.
- En español, inglés, francés y alemán.

¿Aún no tienes servidor? «Probar la demo» abre la app con datos de ejemplo, sin cuenta y sin enviar nada. Después puedes instalar Noyau en un ordenador o servidor desde getnoyau.com.

Noyau Connect (opcional): una suscripción mensual o anual te da una dirección segura para acceder a tus máquinas desde cualquier lugar, sin VPN ni puertos abiertos, con notificaciones. En la app, el tráfico va cifrado de extremo a extremo: el relé no ve tus datos (desde un navegador, está protegido por TLS solo hasta el relé). Tu VPN o tu túnel siguen siendo una opción gratuita. Renovación automática, cancelable en cualquier momento desde los ajustes de la tienda.

Sin anuncios ni rastreadores. La app solo habla con tu servidor y, si lo activas, con el relé de Noyau Connect.

Condiciones de uso: https://getnoyau.com/terms
Privacidad: https://getnoyau.com/privacy

## Deutsch

- **App-Name:** Noyau: KI-Agenten
- **Untertitel:** KI-Agenten selbst gehostet
- **Schlüsselwörter:** Agent,KI,Code,selbst gehostet,Terminal,tmux,Server,Entwickler,Open Source,Aufgaben,Notizen,VPN
- **Werbetext:** Die Kommandozentrale für deine selbst gehosteten KI-Coding-Agenten, in der Hosentasche: Threads, Diffs, Freigaben und Alarme. Teste die Demo ohne Konto.
- **Kurzbeschreibung (Play):** Die Kommandozentrale für deine selbst gehosteten KI-Agenten.

**Beschreibung:**

Noyau ist die Kommandozentrale für deine KI-Agenten, in der Hosentasche. Die App verbindet sich mit deinem Noyau-Server, dem Open-Source-Arbeitsbereich, der deine Coding-Agenten auf deinem eigenen Rechner ausführt: zu Hause oder unterwegs kostenlos über dein VPN (WireGuard, Tailscale) oder deinen eigenen Tunnel. Deine Daten bleiben bei dir.

- Agenten-Threads: Sieh, was deine Agenten tun, antworte, starte sie neu oder halte sie an.
- Startseite: Agenten, die auf deine Antwort warten, laufende Projekte und, wenn du willst, die Nutzung deiner Modelle.
- Projekte, Aufgaben und Notizen, teilweise offline verfügbar.
- Benachrichtigungen, wenn ein Agent dich braucht.
- Face ID oder Fingerabdruck zum Entsperren der App.
- Einfache Verbindung: im selben WLAN findet die App deinen Computer von selbst, sonst scannst du den QR-Code aus Noyau.
- Auf Deutsch, Englisch, Französisch und Spanisch.

Noch kein Server? „Demo ausprobieren" öffnet die App mit Beispieldaten, ohne Konto und ohne etwas zu senden. Danach kannst du Noyau von getnoyau.com auf einem Computer oder Server installieren.

Noyau Connect (optional): Ein Monats- oder Jahresabo gibt dir eine sichere Adresse, um deine Rechner von überall zu erreichen, ohne VPN oder offenen Port, mit Benachrichtigungen. In der App ist der Verkehr Ende-zu-Ende-verschlüsselt: Das Relay sieht deine Daten nicht (im Browser ist er nur bis zum Relay per TLS geschützt). Dein VPN oder Tunnel bleibt eine kostenlose Option. Automatische Verlängerung, jederzeit in den Store-Einstellungen kündbar.

Keine Werbung, keine Tracker. Die App spricht nur mit deinem Server und, wenn du es aktivierst, mit dem Noyau-Connect-Relay.

Nutzungsbedingungen: https://getnoyau.com/terms
Datenschutz: https://getnoyau.com/privacy

## Visuels

| Fichier (Fichiers > Refonte) | Taille | Usage |
|---|---|---|
| `store-iphone-6.9-<langue>-*.png` | 1320×2868 | App Store iPhone 6,9" |
| `store-iphone-6.5-<langue>-*.png` | 1242×2688 | App Store iPhone 6,5" |
| `store-ipad-13-<langue>-*.png` | 2064×2752 | App Store iPad 13" |
| `store-play-phone-<langue>-*.png` | 1080×2160 | Play, téléphone |
| `store-play-icon-512.png` | 512×512 | Play, icône |
| `store-play-feature-<fr|en>-1024x500.png` | 1024×500 | Play, bannière |

Captures en `fr`, `en`, `es` et `de` (`STORE_CAPTURE_LANGS=fr,en,es,de`). Écran d'abonnement pour la relecture Apple : `STORE_CAPTURE_SUBSCRIPTION=1`, serveur lancé avec `VITE_NOYAU_HOME=1 VITE_NOYAU_STORE=1`.

Regénérer : `STORE_CAPTURE=<dossier> PW_PORT=4193 npx playwright test store-capture --workers=1` puis `node scripts/store-graphics.mjs <dossier>`.

### App Store : captures marketing et App Preview

En ligne sur App Store Connect depuis le 2 décembre 2026 (0.277.0).

- **Captures marketing** : titre et accroche par écran (`scripts/store-marketing/copy.mjs`), fond Noyau, app dans un cadre générique. 3 tailles × 4 langues × 5 écrans.
  `STORE_RAW=<captures brutes> STORE_OUT=<sortie> node scripts/store-marketing/shots.mjs` (`LANGS=`, `DEVICES=` pour filtrer).
- **App Preview** : 886×1920, 30 fps, 29,6 s, H.264 avec piste audio muette. Intro et fin en three.js (logo et particules), au milieu le vrai parcours de l'app en démo, avec légendes, transitions et touches animées.
  Build store servi sur `localhost:5361` (`vite build --outDir <tmp>` puis `vite preview`), ffmpeg avec libx264 (`FFMPEG=`), `DISPLAY` vidé si aucun serveur X n'est joignable (sinon WebGL ne démarre pas) :
  `STORE_OUT=<sortie> node scripts/store-marketing/video.mjs <langue>`.
- Apple exige que l'aperçu montre surtout l'app elle-même : garder le three.js pour l'intro et la fin.
