# 0012 Easy address through a local authority limited to one name

## Context
Browsers warn on Noyau's address, which also carries a port or an IP. Phones, passkeys and notifications need a trusted HTTPS address. Installations have no domain, may be offline, and often share the computer with other services and with agents running under the same account.

## Decision
Each installation creates a second local authority, used only for `https://noyau.local`, and asks the browsers of the computer to trust it after one consent. Name constraints limit it to that name and exclude every IP address, and it may only sign server certificates: agents can read its key, so the constraint is the real protection. The first authority keeps serving IP addresses and paired phones.

A public certificate per installation was refused for now: it needs a service whose failure stops every address at renewal, puts names in public logs, and does not work offline or behind DNS rebinding protection.

On Linux, ports 80 and 443 are redirected by the kernel, never proxied: behind a proxy every caller looks local, and Noyau gives local callers more rights. A socket holds the ports, so a web server installed later gets a normal "address already in use".

On macOS, Noyau listens on both ports itself, which needs no administrator right on every address at once, and turns other computers away when it is limited to this one. The Mac learns the name from its own `dns-sd` service, because it does not hear the network answers of its own programs.

On Windows, where Noyau runs inside WSL, Windows itself passes ports 443 and 80 of the computer's own loopback address on to Noyau. It would hide the address of any other caller, so other devices are left out. One administrator window makes every change or none, from a script checked against a digest. Windows is written but not offered yet: it was only tried on Windows Server, not on Windows 10 or 11, nor with a person in front of the administrator window.

## Consequences
- Another name means another authority, trusted again on each device.
- The easy address is a new site for browsers: people sign in again, and passkeys belong to it.
- Noyau never sends a lasting HSTS there, or the name would be unusable once switched off.
- `noyau easy-address disable` and `noyau uninstall` take Noyau's part out of the files as they are then. Two details are not put back: the spacing of a Firefox policy file that existed, and a missing line end at the end of `/etc/hosts`.
- Agents can write in Noyau's folder, so the administrator step writes and runs nothing found there: its programs come from the system's folders, and its files from the current system files and an authority checked against the limits above. An authority with other limits is refused.
- The authority stays out of backups and takeovers.
- If installing the authority on phones proves to be where people give up, a public certificate is worth another look.
