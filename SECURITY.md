# Security Policy

## Supported versions

Only the latest release receives security fixes. Update with `noyau update`.

## Reporting a vulnerability

Please **do not** open a public issue, discussion or pull request for a vulnerability.

- Preferred: a [private security advisory](https://github.com/getnoyau/noyau/security/advisories/new) on GitHub.
- Or e-mail **contact@getnoyau.com** (subject: "Security").

Include the affected component (`apps/server/`, `apps/web/src/`, `apps/server/bin/`, plugins, mobile or desktop app), the version, and minimal steps or a proof of concept.

We acknowledge reports within 48 hours, agree on a fix and a disclosure date with you, and credit you in the advisory unless you prefer otherwise. Please give us a reasonable time to ship a fix before any public disclosure.

## Scope

In scope: the Noyau server, web interface, CLI, installers, official plugins and apps. Out of scope: vulnerabilities in the AI agents Noyau runs (report them to their vendors), social engineering, and attacks that need an already compromised machine or admin account.

## Security architecture highlights

- **Per-user Linux sandboxing**: non-admin profiles run agents inside `bwrap` + Landlock namespaces with restricted filesystem visibility ([docs/securite-multi-utilisateurs.md](docs/securite-multi-utilisateurs.md)).
- **Encrypted project vault**: secrets and key files are encrypted on disk and injected without printing plaintext values in agent logs.
- **No telemetry**: Noyau sends no analytics or usage telemetry by default.
