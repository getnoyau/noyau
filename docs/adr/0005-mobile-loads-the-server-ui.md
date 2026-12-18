# 0005 Mobile apps load the server's signed web bundle

## Context
Store reviews take days, while the web app changes several times a day. A store binary that embeds its own UI would fall behind the server it talks to.

## Decision
The Capacitor apps (`apps/mobile/`) are thin shells. They download the web bundle from the user's own server (`/api/mobile/ui`), check its signature (`ui-bundle-routes.js`, key in the data folder) and run it. A new store build is needed only when native code changes (`packages/shared/native-ui.js` API level).

## Consequences
- UI fixes reach phones with the next server update, without TestFlight or Play review.
- The UI must handle older native shells: native calls are gated by the shell's API level.
- The signing key protects phones from a tampered bundle served by a proxy.
