# 0008 Remote access through an end-to-end encrypted relay

## Context
Most users cannot open a port or run a VPN, yet want their phone to reach their machine. A relay that could read traffic would hold every user's agents, files and tokens.

## Decision
Noyau Connect (`apps/connect/`, Cloudflare Workers and D1) only pairs devices, sends push notifications and forwards frames. The phone and the instance open an end-to-end encrypted channel over it (`packages/shared/noyau-home-e2e*.js`: X25519, Ed25519 identity pinned on first use or from the QR code, AES-GCM records).

## Consequences
- The relay sees accounts, device lists and traffic volume, not content.
- Older WebViews without X25519 or Ed25519 fall back visibly instead of downgrading silently.
- The protocol lives in `packages/shared` so both ends share one implementation and its tests.
