# New devices from the Internet

A device Noyau does not know, signing in from the Internet, opens no session. It shows a code and waits. A device already signed in to that account shows the same code, the device and where it signs in from, with Allow and Refuse.

## Where a request comes from

`apps/server/request-origin.js` decides from the connection and every forwarding hop. Home is this computer, the local network and a VPN. Everything else is the Internet, and so is anything unclear. Requests from Noyau Connect are recognised by the tunnel's own connection, or by a secret of each startup that only the tunnel adds and that is removed at once. A header sent by a visitor changes nothing.

Limits: a proxy on this computer that forwards without any `X-Forwarded-*` header looks like the computer itself. Behind Docker, set the exposure mode, so that the gateway address counts as the Internet.

## Ways in, from the Internet on a new device

| Way in | What happens | Why |
|---|---|---|
| Username and password, account switch | Waits | A password can be stolen |
| Recovery (access) key typed on the sign-in screen | Waits | Same |
| Single sign-on | Waits | The provider's password can be stolen |
| Passkey | Enters | The device checked a fingerprint, a face or a PIN, and a passkey cannot be typed on a false page |
| Biometric unlock | Enters | Its secret was given to that phone after a sign-in |
| Invitation or reset link | Enters | An administrator made it, for one use |
| Sign-up, first setup | Enters | The account has no other device |
| Access key sent directly (header, WebSocket, download, ticket) | Refused, 401 | It would skip every check |
| Agent tokens, login tokens without a registered session | Refused, 401 | Whoever has the access key can make them |
| API tokens, plugin and extension tokens | Unchanged | Created by a signed-in person, listed and revocable |
| Phone pairing over Wi-Fi | Refused from the Internet | It only exists on the local network. The phone is tied to the device that allowed it, so "It was not me" removes both |

At home, on a VPN and on the computer, nothing changes. Devices signed in before this version stay signed in; their old cookie counts for 30 days, or until the next password change.

## Rules

- A request lasts 10 minutes, works once, and an account has at most 3 at a time.
- The waiting device gets the same answers whether the password was right, wrong, refused or expired: "waiting" until the end.
- Refusing, or changing the password, ends every waiting request of the account.
- A notification only opens Noyau. The answer is given on a signed-in screen; agents and API tokens cannot give it.
- Every new device sends one alert, wherever it signs in from. For 24 hours, a passkey, a biometric unlock, an API token, an extension or a gateway key it adds sends one too.
- For its first 24 hours, a device cannot remove the devices that allowed it, their access, or change the password if another device allowed it. Removing any other older device or access asks for the password, or a passkey it did not make itself, and alerts everyone. Agents cannot remove devices.
- After a single sign-on, the page receives its request through a cookie read once, never through the address: a link cannot open the waiting screen with somebody else's code.
- "It was not me", in Settings > My account, signs the device out with the devices it allowed and the access they created. The device in use stays signed in.

## Known limits

- The 24-hour rule covers what a device does to its own account. An administrator's new device can still act on any account from Administration (sign out, reset a password, disable, remove). Each of these actions is written to the journal.
- Deleting your own account asks for the password, from a new device too, but nothing more: somebody who has the password and was let in can delete the account at once.
- An agent running under the same system user as Noyau can read the access key from the disk.

## No other device signed in

Sign in from home or a VPN, use a passkey, or run this on the computer where Noyau is installed:

```bash
noyau devices                    # requests waiting
noyau devices approve ABC DEF    # the code shown by the new device
noyau devices refuse ABC DEF
```

## Settings

- **Administration > Remote access > Approve new devices from the Internet**: on by default. Turning it off asks for the password or a passkey.
- **Access key from the Internet**: refused by default. If a tool of yours breaks, give it an API token. Until then, on the computer only: `noyau config set remote-access-key true`. The app cannot change this setting. Each refusal is written to the journal with its date, kind of route and kind of device, never the key.

## What visitors can read

Someone from the Internet who is not signed in gets no exact version (`/version.json`, the page, `/ui-manifest.json`), no local certificate (`/noyau-ca.cer`, `/noyau-easy.cer`), over HTTPS or plain HTTP, and no instance identity from `/api/exposure/probe`. `/version.json` keeps the build, its entry file and the oldest accepted app, which installed apps need to update. Noyau is open source: comparing the page's files with public releases can still tell the version.
