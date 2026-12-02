// SPDX-License-Identifier: AGPL-3.0-only
// Ed25519 public key of the official plugin catalogue (getnoyau/noyau-plugins), SPKI PEM. The private half lives only
// in the founder's vault and in the catalogue's GitHub Actions secret; index.json is refused unless it verifies here.
export const REGISTRY_PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEALiDCw9sz1/6dnkIxY2nmDwf7p+Swi4b0Kvg2DApLi94=
-----END PUBLIC KEY-----`;
