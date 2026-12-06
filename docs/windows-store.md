# Microsoft Store publishing plan

Goal: install the Windows desktop app without the SmartScreen "unknown publisher" warning.

## Why the Store

| Route | SmartScreen | Cost | Founder action |
|---|---|---|---|
| MSIX in the Microsoft Store | None: Microsoft signs the package | Partner Center account (free for individuals since 2025; company account has a one-time fee, check at signup) | Create the account, verify identity |
| Signed .exe outside the Store | Gone once the certificate has reputation | Azure Trusted Signing (monthly) or an OV/EV certificate (yearly) | Identity validation; Trusted Signing may not accept individuals outside the US/Canada |
| Unsigned .exe (today) | "More info → Run anyway" | 0 | None |

Recommendation: the Store (MSIX) first. Keep the unsigned .exe, portable and zip on GitHub for people who avoid the Store.

## Steps

1. **Founder:** create a Partner Center developer account (individual or company), reserve the name "Noyau", and note the *Package/Identity/Name*, *Publisher* (`CN=…`) and *PublisherDisplayName*.
2. **Build:** add an `appx` target in `apps/desktop/app/electron-builder.config.cjs`, used only by a dedicated CI job:
   - fill `appx.identityName`, `publisher`, `publisherDisplayName` from step 1 (repository variables, not secrets);
   - use `applicationId: "Noyau"` with `x64` and `arm64`;
   - add Store logos (44, 150, 310×150 px, StoreLogo 50 px) generated from `build/icon.png` into `build/appx/`;
   - declare the `noyau://` protocol in the manifest (check that electron-builder carries `protocols` into AppxManifest);
   - build on `windows-latest` (needs `makeappx` from the Windows SDK). Do not sign: the Store re-signs the package.
3. **App behaviour under MSIX:**
   - `process.windowsStore === true`: hide any "download a new version" prompt, because the Store updates the app (the app has no electron-updater today);
   - user data lives in the virtualised `%LOCALAPPDATA%\Packages\…`: check that the local-server discovery (WSL `127.0.0.1:4242`) and `noyau://` links still work;
   - `runFullTrust` is required (electron-builder adds it) so the app can call `wsl.exe` and open the browser.
4. **Listing:** short and long description (FR/EN/ES/DE, from `apps/site/i18n`), 4+ screenshots at 1920×1080, category Developer tools, privacy URL `https://getnoyau.com/privacy/`, support URL `https://getnoyau.com/support/`, IARC age rating questionnaire.
5. **Certification:** submit the `.appx`/`.msix` in Partner Center and expect a few days of review. A common refusal cause is an app that does nothing without a server, so the listing and the first screen must say that Noyau connects to a server you install (`install.ps1`) or to a remote one.
6. **Release flow:** the release CI uploads the MSIX as an artifact, then the founder submits it manually. Once stable, automate with the Microsoft Store submission API (Partner Center Azure AD app, `msstore` CLI) using secrets from the vault.

## Tests before submission (Windows VM `noyau-win`)

- `Add-AppxPackage` on the unsigned package in developer mode: launch, tray, `noyau://` link, connection to the WSL server.
- Windows App Certification Kit (`appcert.exe`) on the package: no failure.
- Uninstall: no files left outside the package folder.
