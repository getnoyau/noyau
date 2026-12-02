# Chiffrer le disque de la machine Noyau

Noyau garde ses clés dans son dossier de données (`.data`, fichiers en mode 600) : clé d'accès maîtresse, clé de signature de l'interface, `secret.key`, clés Notion, Enable Banking et VAPID, identité Noyau Connect. Ces fichiers restent lisibles par quiconque lit le disque. Les chiffrer dans `.data` ne servirait à rien, puisque la clé de déchiffrement serait rangée à côté.

La protection qui compte est celle du disque entier. Elle couvre aussi un disque volé, une machine perdue ou un disque jeté.

## Recommandation

| Système | Outil | Où |
|---|---|---|
| Linux | LUKS (dm-crypt) | À l'installation du système : « Chiffrer le disque ». Après coup, il faut réinstaller ou migrer : `cryptsetup` ne chiffre pas un disque en place sans risque. |
| macOS | FileVault | Réglages Système › Confidentialité et sécurité › FileVault |
| Windows | BitLocker (Pro) ou chiffrement de l'appareil (Famille) | Paramètres › Confidentialité et sécurité › Chiffrement de l'appareil |
| Docker, VPS | Volume chiffré de l'hébergeur, ou LUKS sur le volume monté en `/data` | Console de l'hébergeur |

- Garder la clé de récupération hors de la machine, par exemple dans un gestionnaire de mots de passe.
- Une machine qui redémarre seule (coupure de courant) attend le mot de passe du disque avant de relancer Noyau. Sur un serveur sans écran, prévoir un déverrouillage à distance (`dropbear-initramfs`) ou TPM (`systemd-cryptenroll --tpm2-device=auto`).

## Sauvegardes

- Une sauvegarde de `.data` contient les mêmes clés : elle doit être chiffrée elle aussi (`restic`, `borg`, Time Machine chiffrée, coffre de l'hébergeur).
- Ne pas sortir les fichiers de clés de la sauvegarde (`access-token`, `signing-key`, `secret.key`, `vapid.json`, `*.pem`) : sans eux, les secrets scellés ne se rouvrent plus. Les garder, mais dans une sauvegarde chiffrée.
