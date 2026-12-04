# Release signing keys

Release key: `noyau-release`, ed25519, fingerprint `SHA256:AHeYuMSl7xmHdPCulSeeUAm32c4sMTgSW22BVJyTS9Q`. Private key: `~/.ssh/noyau_release_signing` on the release machine only, never committed.

| Signed object | Namespace | Checked by |
|---|---|---|
| Tag `vX.Y.Z` | `git` | `noyau update` and Administration > Update (`git tag -v` against this folder of the installed version), `install.sh` (key embedded in the script) |
| `apps/runner/bundle.sig` (SHA-256 of the runner files) | `noyau-runner` | Runners with auto-update on (key pinned in `apps/runner/protocol.mjs`) |
| `scripts/install.sh.sig`, `scripts/install.sh.sha256` | `file` | Users who check the installer before running it (`apps/site/docs/en/install.md`) |

An unsigned tag or a tag signed by another key is refused. The keys read are those of the version already installed: a release cannot bring its own keys to get accepted. `*.asc` / `*.gpg` files (OpenPGP public keys) are also accepted for tags.

## Sign a release

Run on the tree that is published (the public export clone), after the version bump:

```bash
node scripts/sign-release-tag.mjs sign                       # in the private repo: refreshes the 3 signature files; commit if they changed
node scripts/sign-release-tag.mjs tag vX.Y.Z --repo <clone>  # signed annotated tag on HEAD, then git tag -v; never pushed
```

`tag` refuses a dirty tree, a `package.json` version other than `X.Y.Z`, an existing tag and stale signature files. ed25519 signatures are deterministic: unchanged files keep the same `.sig`.

## Rotate the key

1. `ssh-keygen -t ed25519 -C noyau-release -f ~/.ssh/noyau_release_signing_new`.
2. Add its line to `allowed_signers` (keep the old one), set `RELEASE_SIGNING_KEY` in `apps/runner/protocol.mjs` and `RELEASE_SIGNER` in `scripts/install.sh` to the new key, update the fingerprint here and in `apps/site/docs/en/install.md`.
3. Release that version signed with the **old** key: installs and runners on the old key accept it and receive the new key.
4. From the next release, sign with the new key; remove the old line once installs have moved on. If the old key is compromised, remove it at once: existing installs then need `install.sh` again.
